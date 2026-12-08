# EG Eloma — GitHub + Azure Deployment Guide

Stack mapping:

| Layer    | Azure service                                  |
|----------|------------------------------------------------|
| Frontend | Azure Static Web Apps                          |
| Backend  | Azure App Service (Linux, Node 22)             |
| Database | Azure Database for PostgreSQL – Flexible Server|
| Files    | Azure Blob Storage (optional, `STORAGE_DRIVER=azure`) |

---

## 0. Prerequisites

```bash
node -v      # >= 20
az --version # Azure CLI — https://aka.ms/installazurecli
gh --version # optional, GitHub CLI
az login
az account set --subscription "<SUBSCRIPTION_ID>"
```

---

## 1. Push project to GitHub

This folder should be its **own** repository (parent `E:\website` repo mein mat daalein).

```bash
cd "E:/website/Digital Saas"
git init
git add .
git commit -m "Initial commit: EG Eloma SaaS platform"
git branch -M main

# GitHub CLI se (easiest)
gh repo create eg-digital --private --source=. --remote=origin --push

# ya manually: GitHub par khaali repo banayein, phir
# git remote add origin https://github.com/<user>/eg-digital.git
# git push -u origin main
```

Check karein ki `.env` files commit **nahi** hui:
```bash
git ls-files | grep -i "\.env$"   # output khaali hona chahiye
```

---

## 2. Azure resources banayein

```bash
RG=eg-digital-rg
LOC=australiaeast
PG=eg-digital-pg          # globally unique hona chahiye
API=eg-digital-api        # globally unique hona chahiye
PLAN=eg-digital-plan
PGADMIN=egadmin
PGPASS='<StrongPassword!2026>'

az group create -n $RG -l $LOC
```

### 2a. PostgreSQL Flexible Server

Agar server pehle se hai to ye step skip karke sirf firewall + database check karein.

```bash
az postgres flexible-server create \
  --resource-group $RG --name $PG --location $LOC \
  --admin-user $PGADMIN --admin-password "$PGPASS" \
  --tier Burstable --sku-name Standard_B1ms \
  --storage-size 32 --version 16 \
  --public-access 0.0.0.0

az postgres flexible-server db create -g $RG -s $PG -d egdigital

# Azure services (App Service) ko connect karne do
az postgres flexible-server firewall-rule create \
  -g $RG -n $PG --rule-name AllowAzureServices \
  --start-ip-address 0.0.0.0 --end-ip-address 0.0.0.0

# Apna local IP (migrations/psql local se chalane ke liye)
az postgres flexible-server firewall-rule create \
  -g $RG -n $PG --rule-name MyLaptop \
  --start-ip-address <YOUR_IP> --end-ip-address <YOUR_IP>
```

Connection string (SSL mandatory hai):

```
postgresql://egadmin:<PASSWORD>@eg-digital-pg.postgres.database.azure.com:5432/egdigital?sslmode=require
```

> Password mein `@ : / ?` jaise characters ho to URL-encode karein (`@` → `%40`).

### 2b. App Service (backend)

```bash
az appservice plan create -g $RG -n $PLAN --is-linux --sku B1
az webapp create -g $RG -p $PLAN -n $API --runtime "NODE:22-lts"

# hum node_modules ke saath zip bhej rahe hain -> Oryx build band
az webapp config appsettings set -g $RG -n $API --settings \
  SCM_DO_BUILD_DURING_DEPLOYMENT=false \
  WEBSITE_RUN_FROM_PACKAGE=0

# har start par migrations chalein, phir server
az webapp config set -g $RG -n $API \
  --startup-file "npx prisma migrate deploy && node dist/server.js"
```

### 2c. Static Web App (frontend)

```bash
az staticwebapp create -g $RG -n eg-digital-web -l eastasia --sku Free
az staticwebapp secrets list -g $RG -n eg-digital-web --query "properties.apiKey" -o tsv
```
Ye API key aage GitHub secret mein jayegi.

---

## 3. Backend environment variables (App Service)

```bash
az webapp config appsettings set -g $RG -n $API --settings \
  NODE_ENV=production \
  DATABASE_URL="postgresql://egadmin:<PASSWORD>@$PG.postgres.database.azure.com:5432/egdigital?sslmode=require" \
  JWT_SECRET="$(openssl rand -hex 32)" \
  JWT_REFRESH_SECRET="$(openssl rand -hex 32)" \
  JWT_ACCESS_EXPIRES=15m \
  JWT_REFRESH_EXPIRES=7d \
  CORS_ORIGIN="https://<swa-hostname>.azurestaticapps.net" \
  APP_URL="https://<swa-hostname>.azurestaticapps.net" \
  PAYMENT_PUBLIC_BASE_URL="https://<swa-hostname>.azurestaticapps.net" \
  SUPER_ADMIN_EMAIL="admin@egdigital.com.au" \
  SUPER_ADMIN_PASSWORD="<StrongAdminPassword>" \
  STORAGE_DRIVER=local \
  DEFAULT_CURRENCY=AUD DEFAULT_LOCALE=en-AU \
  GEOCODING_ENABLED=true
```

Notes:
- `PORT` set **mat** karein — App Service khud inject karta hai.
- Blob storage use karna ho: `STORAGE_DRIVER=azure` + `AZURE_STORAGE_CONNECTION_STRING` + `AZURE_STORAGE_CONTAINER`.
- App Service ka local disk ephemeral hai — production mein uploads ke liye Blob recommended hai.

---

## 4. GitHub secrets

Repo → Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|--------|-------|
| `AZURE_WEBAPP_PUBLISH_PROFILE` | `az webapp deployment list-publishing-profiles -g $RG -n $API --xml` ka pura XML |
| `AZURE_STATIC_WEB_APPS_API_TOKEN` | step 2c wali API key |
| `VITE_API_URL` | `https://<api>.azurewebsites.net/api` |

```bash
az webapp deployment list-publishing-profiles -g $RG -n $API --xml
```

`.github/workflows/backend.yml` mein `AZURE_WEBAPP_NAME` ko apne App Service ke naam se badal dein.

---

## 5. Database migrate + seed (pehli baar)

Startup command har deploy par `prisma migrate deploy` chala deta hai, lekin **seed** manually ek baar chalana hoga:

```bash
cd backend
# local terminal se, Azure DB ki taraf point karke
export DATABASE_URL="postgresql://egadmin:<PASSWORD>@eg-digital-pg.postgres.database.azure.com:5432/egdigital?sslmode=require"
npx prisma migrate deploy
npm run seed
```

Windows PowerShell mein:
```powershell
$env:DATABASE_URL="postgresql://egadmin:<PASSWORD>@eg-digital-pg.postgres.database.azure.com:5432/egdigital?sslmode=require"
npx prisma migrate deploy
npm run seed
```

---

## 6. Deploy

```bash
git push origin main
```
Dono workflows chalenge. GitHub → Actions tab par status dekhein.

Verify (real hostname — regional suffix ke saath):
```bash
curl https://eg-digital-api-fcgbfcajbqehgpd5.australiaeast-01.azurewebsites.net/api/health
# {"success":true,"message":"ok","data":{"up":true}}
```
Phir SWA URL kholein aur `/login` par super-admin credentials se login karein.

---

## 7. Custom domain (optional)

```bash
az staticwebapp hostname set -g $RG -n eg-digital-web --hostname app.egdigital.com.au
az webapp config hostname add -g $RG --webapp-name $API --hostname api.egdigital.com.au
```
Domain badalne ke baad `CORS_ORIGIN`, `APP_URL`, `PAYMENT_PUBLIC_BASE_URL` aur `VITE_API_URL` update karke re-deploy karein.

---

## 8. Email bhejna — inbox mein aaye, spam mein nahi

### 8.0 Abhi ka setup (2026-12-08 se) — Microsoft 365 `help@` + `billing@egeloma.com`

Emails Microsoft 365 se **Microsoft Graph API** ke through jaati hain:
- **Invoice / billing** → **`billing@egeloma.com`** (`BILLING_EMAIL_FROM`)
- **OTP, password reset aur baaki sab** → **`help@egeloma.com`** (`EMAIL_FROM`)

Recipient ko sender ka naam **us mailbox ka display name** dikhta hai (M365 admin
center mein set hota hai) — code ka diya naam Microsoft ignore karta hai.
Portal `https://portal.egeloma.com` par hai; purana `teamegdigital.com` (aur uska
`no-reply@teamegdigital.com` sender + Brevo) band hai.

App Service env variables:
```
EMAIL_PROVIDER=graph
EMAIL_FROM=help@egeloma.com
EMAIL_FROM_NAME=EG Eloma
RESET_EMAIL_FROM=help@egeloma.com      # optional — khali ho to EMAIL_FROM
BILLING_EMAIL_FROM=billing@egeloma.com # invoice emails — khali ho to EMAIL_FROM
M365_TENANT_ID=<tenant id>
M365_CLIENT_ID=<client id>
M365_CLIENT_SECRET=<secret value>
APP_URL=https://portal.egeloma.com
PUBLIC_PORTAL_URL=https://portal.egeloma.com
EMAIL_LOGO_URL=https://portal.egeloma.com/eg-eloma-logo.png
EMAIL_MARK_URL=https://portal.egeloma.com/eg-eloma-mark.png
CORS_ORIGIN=https://portal.egeloma.com
```
- Entra ID app ko **Microsoft Graph → Application permission `Mail.Send`** + **admin consent** chahiye (steps 8.2 (b) mein).
- Invoice emails ki copy `billing@` ke, aur notifications ki copy `help@` ke **Sent Items** mein rehti hai; reset links aur sign-in codes ki nahi.
- Invoice ka reply `billing@` par aata hai (jab tak `EMAIL_REPLY_TO` set na ho — woh set ho to saare replies wahan jaate hain).
- Boot log mein `Email provider ready` + `provider: "graph"` dikhna chahiye. `Email is NOT deliverable` dikhe to `M365_*` adhoora hai.
- Spam se bachne ke liye `egeloma.com` ke DNS (GoDaddy) par Microsoft 365 ke SPF (`include:spf.protection.outlook.com`), DKIM (M365 Defender portal se enable) aur DMARC records hone chahiye.

> Neeche 8.1 aur 8.2 purana setup hai (Brevo / `teamegdigital.com`), sirf reference ke liye.

Ek hi SMTP transport se saari transactional mail jaati hai: **password reset**,
invoice ("Send to Client"), aur account approve/reject. Yaani `EMAIL_PROVIDER=smtp`
karte hi teeno live ho jaate hain — pehle `console` par test kar lein.

**a) Do env variables, do alag domain — dono set karna zaroori hai:**

| | Value | Env var | Kis liye |
|---|--------|---------|----------|
| Web app | `https://portal.egeloma.com` | `APP_URL` | Email ke andar ka **link** isse banta hai |
| Sender | `no-reply@teamegdigital.com` | `EMAIL_FROM` | Mail **kahan se** jaati hai — SPF/DKIM isi par |

Portal (`APP_URL`) ab `portal.egeloma.com` par hai (2026-12-08 se; purana
`teamegdigital.com` bhi chalu hai). Sender (`EMAIL_FROM`) **`teamegdigital.com` par hi
rakhein**, kyunki SPF/DKIM/DMARC records usi domain par lage hain. SPF/DKIM hamesha
**sender ke domain** par lagta hai — yaani `EMAIL_FROM` ka domain. Agar kabhi
`egeloma.com` se bhejna ho to Brevo mein woh domain add karke uske records GoDaddy
DNS mein lagane honge, warna mail spam mein jayegi.

> ⚠️ `APP_URL` set nahi kiya to default `http://localhost:5173` lag jaata hai aur
> **har email ka link toot jaata hai** — reset bhi, invoice bhi. Production me
> ise `https://portal.egeloma.com` karna mat bhooliye.

**b) Mailbox ki zaroorat nahi hai**

Mail *bhejne* ke liye mailbox nahi chahiye — mailbox *receive* karne ke liye hota
hai. `no-reply@teamegdigital.com` se mail ja sakti hai bina koi inbox bane,
kyunki us address par koi reply nahi aani. Chahiye sirf **domain ka DNS control**.

Isliye hum **Brevo** (transactional email relay) use karte hain, kisi mailbox ka
SMTP nahi. Free tier: 300 mail/din.

**Setup:**
1. Brevo account banayein → account dropdown → **Settings → Senders, Domains, IPs → Domains** → `teamegdigital.com` add karein.
2. Brevo jo TXT records dega (Brevo code + DKIM, aur DMARC) wo domain ke DNS par add karein → **Authenticate**. Verify hone tak asli users ko mail nahi jayegi.
3. **SMTP & API → SMTP** tab se **SMTP key** banayein — API key nahi, dono alag hain.

**c) App Service env variables** (section 3 jaisa):
```
APP_URL=https://portal.egeloma.com      # web domain — email links isse bante hain
EMAIL_PROVIDER=smtp
EMAIL_FROM=no-reply@teamegdigital.com  # sending identity — mailbox nahi, sirf From:
EMAIL_FROM_NAME=EG Eloma
EMAIL_REPLY_TO=                        # reply kahan aaye — no-reply se bhej rahe hain to asli inbox dein
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false                      # 587=STARTTLS(false), 465=SSL(true)
SMTP_USER=<brevo smtp login>           # jaise 9a1b2c@smtp-brevo.com — EMAIL_FROM se alag hota hai
SMTP_PASS=<brevo smtp key>             # account password NAHI
```
> ⚠️ `EMAIL_PROVIDER=smtp` par `SMTP_HOST` blank ho (ya `EMAIL_PROVIDER` bilkul set
> na ho, jo `console` ho jaata hai) — production me app **send karne se mana kar
> degi**: admin ko exact reason wala error dikhega aur invoice `SENT` mark nahi
> hogi. Pehle ye chup-chaap console par log karke "sent" bol deta tha, isliye mail
> kahin nahi jaati thi aur pata bhi nahi chalta tha.
>
> Kabhi bhi check karna ho: **`GET /api/admin/email-status`** (admin token ke saath)
> → `{ provider, canDeliver, reason, from }`. Boot par bhi ek line log hoti hai.

### 8.1 (Purana) Microsoft 365 / Outlook mailbox se bhejna

Brevo ki jagah seedha **Outlook (Microsoft 365) mailbox** se bhejna ho — jaise
`connect@egdigital.com.au` — to method hai **client SMTP submission**. Ye external
recipients (customers) ko bhi bhej sakta hai, aur Azure App Service se bhi chalta
hai (Microsoft third-party hosted app ko explicitly support karta hai).

**App Service env variables:**
```
APP_URL=https://<aapka web domain>
EMAIL_PROVIDER=smtp
EMAIL_FROM=connect@egdigital.com.au
EMAIL_FROM_NAME=EG Eloma
EMAIL_REPLY_TO=connect@egdigital.com.au
SMTP_HOST=smtp.office365.com     # DNS name — IP address kabhi nahi
SMTP_PORT=587                    # 465 NAHI (TLS version support nahi karta);
                                 # 25 Azure App Service par blocked hai
SMTP_SECURE=false                # 587 par STARTTLS upgrade hota hai
SMTP_USER=connect@egdigital.com.au
SMTP_PASS=<us mailbox ka password / app password>
```

**Microsoft side par 3 cheezein zaroori hain:**

1. **Mailbox licensed ho.** `connect@egdigital.com.au` ek asli licensed M365
   mailbox hona chahiye (shared mailbox / alias se client submission nahi hota).

2. **"Authenticated SMTP" us mailbox par ON karein.** Microsoft January 2020 ke
   baad bane tenants me SMTP AUTH **default se OFF** rakhta hai — yahi sabse
   common wajah hai ki credentials sahi hote hue bhi login fail hota hai.
   - Microsoft 365 admin center → **Users → Active users** → mailbox → **Mail**
     tab → **Manage email apps** → **Authenticated SMTP** tick karein.
   - Ya Exchange Online PowerShell:
     `Set-CASMailbox -Identity connect@egdigital.com.au -SmtpClientAuthenticationDisabled $false`

3. **Entra ID "security defaults" OFF hon.** Client SMTP submission basic auth
   use karta hai, jo security defaults ke saath compatible nahi hai. (Isse
   hataane ke bajaye conditional access se tighten karna behtar hai.)

**Agar `SMTP_USER` aur `EMAIL_FROM` alag hain** to us sign-in account ko mailbox
par **Send As** permission chahiye, warna bounce aayega:
`5.7.60 SMTP; Client doesn't have permissions to send as this sender.`

**Limits (client SMTP submission):** 10,000 recipients/din, **30 messages/minute**.
Invoice + reminder volume ke liye kaafi hai.

**SPF / DKIM / DMARC** `egdigital.com.au` par set hon, warna mail spam me jaayegi.
M365 ke liye SPF me `include:spf.protection.outlook.com` hona chahiye.

> ⏳ **Timeline — ye jaan lena zaroori hai.** Microsoft client SMTP submission ka
> **basic auth retire kar raha hai**: December 2026 tak waisa hi chalega, uske baad
> existing tenants me **default se disable** ho jayega, aur 2027 ki second half me
> dobara enable karne ka option bhi hat jayega. Yaani Outlook SMTP abhi kaam karega
> par ye **long-term solution nahi hai**.
>
> Uske baad ke options: **OAuth 2.0 SMTP**, **Azure Communication Services Email**
> (internal + external), ya Graph API. Microsoft ka *High Volume Email*
> (`smtp-hve.office365.com`) **sirf internal recipients** ke liye hai — customers ko
> invoice bhejne ke kaam nahi aayega. Brevo API route (`EMAIL_PROVIDER=brevo`) is
> deprecation se bilkul affected nahi hai.

> ⚠️ `EMAIL_FROM` ka domain **wahi** ho jo Brevo par verify kiya hai. Brevo
> un-verified domain se bhejne se mana kar deta hai — mail chupchaap fail hogi
> aur sirf server log me dikhegi (`Email send failed`).

**Doosre providers (agar Brevo chhodna ho):** SES, Resend, Mailgun — sabhi SMTP
relay dete hain, to sirf `SMTP_*` badalna hoga, code nahi. Mailbox-based relay
(M365 `smtp.office365.com`, Google `smtp.gmail.com`) bhi chalega, par tab asli
mailbox + app password chahiye — aur M365 me "Authenticated SMTP" tenant par
aksar disabled hota hai.

**d) Spam/junk se bachne ke liye DNS records** (domain `teamegdigital.com` ke DNS par — **yeh sabse zaroori hai**, warna mail junk mein jaayega):

Brevo domain-authentication screen par khud ye records dikhata hai — **wahan se
copy karein**, neeche wali table sirf samajhne ke liye hai:

| Record | Type | Value |
|--------|------|-------|
| Brevo code | TXT | `brevo-code:<aapka code>` — ownership proof |
| DKIM | TXT | `v=DKIM1; k=rsa; p=<lamba public key>` |
| DMARC | TXT `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@teamegdigital.com` |

- `EMAIL_FROM` ka domain **wahi** ho jis par ye records lage hain (`teamegdigital.com`).
- Brevo ke paas **automatic setup** bhi hai — DNS provider me Brevo se hi login karke wo khud records daal deta hai. Manual jhanjhat bach jaata hai.
- Pehle se koi **SPF** TXT record hai to **doosra mat banayein** — ek domain par sirf ek SPF chalta hai. Maujooda wale me `include:spf.brevo.com` jod dein.
- Pehle se **DMARC** hai to Brevo poochhega ki replace karna hai — apne maujooda record ko bina dekhe replace mat karein.
- Free email domain (gmail.com, yahoo.com) authenticate nahi ho sakte — isliye `EMAIL_FROM` me personal Gmail kaam nahi karega.
- DMARC `p=none` se shuru karein (sirf report, mail block nahi). Reports saaf aane lagein tab `p=quarantine` karein.
- Test: pehle apne aap ko mail bhejein, phir https://www.mail-tester.com par score check karein (10/10 target).

**e) Password reset ka end-to-end check** (SMTP on karne ke baad):
1. `/employee/forgot-password` par apna email daalein.
2. Mail aaya? Link `https://portal.egeloma.com/employee/reset-password?token=…` hona chahiye — `localhost` dikha to `APP_URL` galat hai.
3. Link kholke naya password set karein. Token **ek baar** hi chalta hai aur **1 ghante** me expire hota hai; reset hote hi us user ke saare purane session logout ho jaate hain.
4. Response hamesha `"If an account exists, a reset link has been sent"` aata hai — email galat ho tab bhi. Ye jaanbujh kar hai (user enumeration rokne ke liye), isliye "success aaya par mail nahi aayi" ka matlab hai: account exist nahi karta, ya SMTP config galat hai. Server logs dekhein.

### 8.2 (Purana) Password reset email — Microsoft 365 `no-reply@egdigital.com.au` se

Sirf **password reset** wali email Microsoft 365 mailbox `no-reply@egdigital.com.au`
se jaati hai, **Microsoft Graph API** ke through (SMTP nahi — usme mailbox password
lagta hai aur Microsoft December 2026 ke baad SMTP basic auth band kar raha hai).
Baaki saari emails (invoice, notifications) pehle jaise `EMAIL_PROVIDER` (Brevo) se.

**a) Mailbox:** `no-reply@egdigital.com.au` Microsoft 365 mein ek mailbox honi
chahiye — licensed user, ya free **shared mailbox** (shared mailbox ko licence nahi chahiye).

**b) Entra ID app registration** (https://entra.microsoft.com):
1. *Applications → App registrations → New registration* — naam jaise `EG Eloma Mailer`, single tenant.
2. *Overview* se **Directory (tenant) ID** aur **Application (client) ID** copy karein.
3. *Certificates & secrets → New client secret* — **Value** copy karein (sirf ek baar dikhti hai). Expiry yaad rakhein; expire hone se pehle naya secret daalna padega.
4. *API permissions → Add → Microsoft Graph → **Application permissions** → `Mail.Send`* → **Grant admin consent**.
5. (Recommended) App ko sirf is ek mailbox tak seemit karein — warna `Mail.Send` org ke kisi bhi mailbox se bhej sakta hai. Exchange Online PowerShell mein:
   ```
   New-DistributionGroup -Name "EG Mailer Senders" -Alias egmailersenders -Type Security -Members no-reply@egdigital.com.au
   New-ApplicationAccessPolicy -AppId <client id> -PolicyScopeGroupId egmailersenders@egdigital.com.au -AccessRight RestrictAccess -Description "EG Eloma mailer: no-reply only"
   ```

**c) App Service env variables:**
```
RESET_EMAIL_FROM=no-reply@egdigital.com.au
RESET_EMAIL_FROM_NAME=EG Eloma
MS_GRAPH_TENANT_ID=<tenant id>
MS_GRAPH_CLIENT_ID=<client id>
MS_GRAPH_CLIENT_SECRET=<secret value>
```
Teeno `MS_GRAPH_*` set na hon to reset email `EMAIL_PROVIDER` (Brevo) se hi jaati
hai, taaki password reset kabhi band na ho. Boot log batata hai kaunsa route chal
raha hai: `Password-reset email provider ready` (Microsoft 365) ya
`MS_GRAPH_* not set — sending through EMAIL_PROVIDER`.

**d) Errors (App Service log stream mein `Password-reset email send failed`):**
- `Microsoft sign-in 401` — client ID ya secret galat / secret expire.
- `Microsoft Graph sendMail 403` — `Mail.Send` application permission ya admin consent missing, ya Application Access Policy is mailbox ko allow nahi karti.
- `Microsoft Graph sendMail 404` — `RESET_EMAIL_FROM` naam ki mailbox tenant mein nahi hai.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Frontend se API call CORS error | `CORS_ORIGIN` mein exact SWA origin ho (trailing `/` nahi), comma-separated multiple allowed |
| `Invalid environment variables` log | App Service settings mein `DATABASE_URL`/`JWT_SECRET` missing ya chhote hain (min 8 chars) |
| `P1001 Can't reach database` | Firewall rule `AllowAzureServices` (0.0.0.0) missing, ya `sslmode=require` nahi laga |
| App Service 503 | Log stream dekhein: `az webapp log tail -g $RG -n $API` |
| SPA refresh par 404 | `frontend/public/staticwebapp.config.json` dist mein aana chahiye |
| Prisma engine error | Build ubuntu runner par hua ho (workflow aisa hi hai) — local Windows `node_modules` deploy na karein |

---

# Appendix — Azure Portal (bina CLI ke)

Agar Azure CLI install nahi karna, sab kuch https://portal.azure.com se ho jayega.
(Teesra option: portal ke top bar mein `>_` **Cloud Shell** — usme `az` pehle se installed hai, to section 2 ke saare commands wahin paste kar sakte hain.)

## P1. Resource group

Portal → search **Resource groups** → **+ Create**
- Name: `eg-digital-rg`, Region: `Australia East` → Review + create

## P2. PostgreSQL database + firewall

Portal → apna **Azure Database for PostgreSQL flexible server** kholein.

**Database banayein:** left menu → **Settings → Databases** → **+ Add**
- Name: `egdigital` → Save

**Firewall:** left menu → **Settings → Networking**
- ✅ *Allow public access from any Azure service within Azure to this server* — **zaroori hai**, warna App Service connect nahi kar payega
- **+ Add current client IP address** — apne laptop se migrate/seed chalane ke liye
- **Save**

Connection string bana lein (SSL mandatory):
```
postgresql://<admin>:<PASSWORD>@<server>.postgres.database.azure.com:5432/egdigital?sslmode=require
```
Password mein special chars ho to URL-encode karein (`@` → `%40`, `#` → `%23`).

## P3. App Service (backend)

Portal → **App Services** → **+ Create → Web App**

| Field | Value |
|---|---|
| Resource group | `eg-digital-rg` |
| Name | `eg-digital-api` (globally unique) |
| Publish | **Code** |
| Runtime stack | **Node 22 LTS** |
| OS | **Linux** |
| Region | `Australia East` |
| Pricing plan | **B1 Basic** (Free F1 se bhi chalega, par sleep karega) |

Deployment tab mein **GitHub Actions = Disable** rakhein — humara apna workflow already repo mein hai.
→ **Review + create**

Ban jaane ke baad:

**a) Startup command** — left menu → **Settings → Configuration → General settings**
```
npx prisma migrate deploy && node dist/server.js
```
→ Save

**b) Environment variables** — **Settings → Environment variables → App settings → + Add** (ek-ek karke):

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` |
| `DATABASE_URL` | P2 wali connection string |
| `JWT_SECRET` | 32+ random chars |
| `JWT_REFRESH_SECRET` | 32+ random chars (alag) |
| `JWT_ACCESS_EXPIRES` | `15m` |
| `JWT_REFRESH_EXPIRES` | `7d` |
| `CORS_ORIGIN` | SWA ka URL, e.g. `https://xyz.azurestaticapps.net` (trailing `/` nahi) |
| `APP_URL` | wahi SWA URL |
| `PAYMENT_PUBLIC_BASE_URL` | wahi SWA URL |
| `SUPER_ADMIN_EMAIL` | `admin@egdigital.com.au` |
| `SUPER_ADMIN_PASSWORD` | strong password |
| `STORAGE_DRIVER` | `local` |
| `DEFAULT_CURRENCY` | `AUD` |
| `DEFAULT_LOCALE` | `en-AU` |
| `GEOCODING_ENABLED` | `true` |

→ **Apply** → **Confirm**

> `PORT` set **mat** karein — App Service khud deta hai.

**c) Publish profile** — App Service ke **Overview** page par top bar → **Download publish profile**. Us `.PublishSettings` file ka **pura content** GitHub secret `AZURE_WEBAPP_PUBLISH_PROFILE` mein jayega.

## P4. Static Web App (frontend)

Portal → **Static Web Apps** → **+ Create**

| Field | Value |
|---|---|
| Resource group | `eg-digital-rg` |
| Name | `eg-digital-web` |
| Plan type | **Free** |
| Region | `East Asia` (SWA sirf kuch regions mein hai) |
| Deployment source | **Other** ← GitHub *mat* chunein |

→ Review + create

> **GitHub source kyun nahi?** Portal khud ek workflow file repo mein commit kar deta hai jo humare `frontend.yml` se takrayega. "Other" chunne se sirf ek deployment token milta hai.

Ban jaane ke baad: **Overview → Manage deployment token** → copy. Ye GitHub secret `AZURE_STATIC_WEB_APPS_API_TOKEN` hai.
URL bhi Overview par milega — usi ko App Service ke `CORS_ORIGIN`/`APP_URL` mein daalein.

## P5. GitHub secrets

Repo → **Settings → Secrets and variables → Actions → New repository secret**

| Secret | Value |
|---|---|
| `AZURE_WEBAPP_PUBLISH_PROFILE` | P3(c) wali file ka pura XML |
| `AZURE_STATIC_WEB_APPS_API_TOKEN` | P4 wala deployment token |
| `VITE_API_URL` | App Service ka **real default hostname** + `/api` (niche note dekhein) |

> ⚠️ **Hostname note:** Naye Azure App Services ka default hostname ab
> `<name>-<hash>.<region>-01.azurewebsites.net` hota hai — sirf
> `<name>.azurewebsites.net` **nahi**. Live API abhi yahan hai:
> `https://eg-digital-api-fcgbfcajbqehgpd5.australiaeast-01.azurewebsites.net/api`
> Exact URL App Service → **Overview → Default domain** se copy karein aur wahi
> `VITE_API_URL` mein daalein.

Aur `.github/workflows/backend.yml` mein `AZURE_WEBAPP_NAME` App Service ka
**resource name** hai (`eg-digital-api`) — hostname nahi. Ise waise hi rehne dein.

## P6. Migrate + seed (local se, ek baar)

Ye step CLI ke bina bhi chalega — sirf Node chahiye:

```powershell
cd "E:/website/Digital Saas/backend"
$env:DATABASE_URL="postgresql://<admin>:<PASSWORD>@<server>.postgres.database.azure.com:5432/egdigital?sslmode=require"
npx prisma migrate deploy
npm run seed
```

## P7. Deploy chalayein

GitHub repo → **Actions** tab → "Deploy Backend" → **Run workflow** → `main`
Phir "Deploy Frontend" → **Run workflow**

Verify: `https://eg-digital-api-fcgbfcajbqehgpd5.australiaeast-01.azurewebsites.net/api/health` → `{"success":true,...}`
(Exact URL App Service → **Overview → Default domain** se lein.)
Phir SWA URL → `/login` → super-admin credentials.

Logs chahiye to: App Service → **Monitoring → Log stream**
