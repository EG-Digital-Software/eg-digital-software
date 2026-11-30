-- HR employee portal: onboarding, attendance, leave, payslips, letters,
-- policies, interviews, announcements, HR tasks and performance.
-- Additive only: every statement creates a NEW "Hr*" table, index or a foreign
-- key between two new tables. No existing table or row is touched.

-- CreateTable
CREATE TABLE "HrEmployee" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "empId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Nesting',
    "statusDate" TEXT,
    "statusHistory" JSONB NOT NULL DEFAULT '[]',
    "country" TEXT NOT NULL DEFAULT 'AU',
    "position" TEXT,
    "employmentType" TEXT NOT NULL DEFAULT 'Full-time, permanent',
    "startDate" TEXT,
    "manager" TEXT,
    "hourlyRate" DECIMAL(10,2),
    "monthlyGross" DECIMAL(12,2),
    "hoursPerWeek" DECIMAL(5,2) NOT NULL DEFAULT 38,
    "probation" TEXT NOT NULL DEFAULT '6 months',
    "award" TEXT,
    "location" TEXT,
    "payMode" TEXT NOT NULL DEFAULT 'AUTO',
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "roster" JSONB,
    "stepsVerified" JSONB NOT NULL DEFAULT '{}',
    "openingAl" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "openingPl" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrEmployee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrOnboarding" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "secure" TEXT,
    "steps" JSONB NOT NULL DEFAULT '{}',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrOnboarding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrDocument" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "contentType" TEXT,
    "uploadedAt" TIMESTAMP(3),
    "meta" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "verifiedAt" TIMESTAMP(3),
    "failReason" TEXT,
    "failedAt" TIMESTAMP(3),
    "overrideNote" TEXT,
    "overrideAt" TIMESTAMP(3),
    "resubmittedAt" TIMESTAMP(3),
    "prevFailReason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrJob" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "website" TEXT,
    "title" TEXT NOT NULL,
    "fromYm" TEXT NOT NULL,
    "toYm" TEXT,
    "current" BOOLEAN NOT NULL DEFAULT false,
    "location" TEXT NOT NULL,
    "leaving" TEXT NOT NULL,
    "ctcCur" TEXT NOT NULL,
    "ctc" DECIMAL(14,2) NOT NULL,
    "gross" DECIMAL(14,2) NOT NULL,
    "refName" TEXT NOT NULL,
    "refRole" TEXT NOT NULL,
    "refPhone" TEXT NOT NULL,
    "refEmail" TEXT NOT NULL,
    "payslips" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "verifiedAt" TIMESTAMP(3),
    "failReason" TEXT,
    "failedAt" TIMESTAMP(3),
    "overrideNote" TEXT,
    "overrideAt" TIMESTAMP(3),
    "resubmittedAt" TIMESTAMP(3),
    "prevFailReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrTimeClock" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "inAt" TIMESTAMP(3) NOT NULL,
    "breakAt" TIMESTAMP(3),
    "breakMs" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HrTimeClock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrTimesheetDay" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "inAt" TIMESTAMP(3) NOT NULL,
    "outAt" TIMESTAMP(3) NOT NULL,
    "breakMs" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HrTimesheetDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrAttendanceMark" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrAttendanceMark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrCompOff" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "days" DECIMAL(3,1) NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrCompOff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrLeaveRequest" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "hours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "days" DECIMAL(6,1) NOT NULL DEFAULT 0,
    "note" TEXT,
    "certUrl" TEXT,
    "certName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "reason" TEXT,
    "decidedAt" TIMESTAMP(3),
    "resubmitOfId" TEXT,
    "prevReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrLeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrPayslip" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "payDate" TEXT NOT NULL,
    "periodFrom" TEXT NOT NULL,
    "periodTo" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'AUTO',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "gross" DECIMAL(14,2) NOT NULL,
    "tax" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "super" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net" DECIMAL(14,2) NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "fileUrl" TEXT,
    "fileName" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrPayslip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrLetter" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedBy" TEXT,
    "signedName" TEXT,
    "signedAt" TIMESTAMP(3),

    CONSTRAINT "HrLetter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrPolicy" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "requiresSignature" BOOLEAN NOT NULL DEFAULT true,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrPolicyAck" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "signedName" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrPolicyAck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrInterview" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "note" TEXT,
    "fileUrl" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "contentType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrInterview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrAnnouncement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "postedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrAnnouncement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrTask" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "due" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'Normal',
    "note" TEXT,
    "batchId" TEXT,
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrGoal" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "target" TEXT,
    "due" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "progressNote" TEXT,
    "progressAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrGoal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrReview" (
    "id" TEXT NOT NULL,
    "hrId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "strengths" TEXT,
    "improve" TEXT,
    "by" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HrReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrHoliday" (
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "substitute" BOOLEAN NOT NULL DEFAULT false,
    "removed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "HrHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HrEmployee_employeeId_key" ON "HrEmployee"("employeeId");
CREATE UNIQUE INDEX "HrEmployee_empId_key" ON "HrEmployee"("empId");
CREATE UNIQUE INDEX "HrOnboarding_hrId_key" ON "HrOnboarding"("hrId");
CREATE UNIQUE INDEX "HrDocument_hrId_kind_key" ON "HrDocument"("hrId", "kind");
CREATE INDEX "HrJob_hrId_idx" ON "HrJob"("hrId");
CREATE UNIQUE INDEX "HrTimeClock_hrId_key" ON "HrTimeClock"("hrId");
CREATE UNIQUE INDEX "HrTimesheetDay_hrId_date_key" ON "HrTimesheetDay"("hrId", "date");
CREATE UNIQUE INDEX "HrAttendanceMark_hrId_date_key" ON "HrAttendanceMark"("hrId", "date");
CREATE INDEX "HrCompOff_hrId_idx" ON "HrCompOff"("hrId");
CREATE INDEX "HrLeaveRequest_hrId_idx" ON "HrLeaveRequest"("hrId");
CREATE INDEX "HrLeaveRequest_status_idx" ON "HrLeaveRequest"("status");
CREATE UNIQUE INDEX "HrPayslip_hrId_periodKey_key" ON "HrPayslip"("hrId", "periodKey");
CREATE INDEX "HrLetter_hrId_idx" ON "HrLetter"("hrId");
CREATE UNIQUE INDEX "HrPolicyAck_policyId_hrId_version_key" ON "HrPolicyAck"("policyId", "hrId", "version");
CREATE INDEX "HrInterview_hrId_idx" ON "HrInterview"("hrId");
CREATE INDEX "HrTask_hrId_idx" ON "HrTask"("hrId");
CREATE INDEX "HrGoal_hrId_idx" ON "HrGoal"("hrId");
CREATE INDEX "HrReview_hrId_idx" ON "HrReview"("hrId");
CREATE UNIQUE INDEX "HrHoliday_country_date_name_key" ON "HrHoliday"("country", "date", "name");

-- AddForeignKey (new HR tables only)
ALTER TABLE "HrOnboarding" ADD CONSTRAINT "HrOnboarding_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrDocument" ADD CONSTRAINT "HrDocument_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrJob" ADD CONSTRAINT "HrJob_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrTimeClock" ADD CONSTRAINT "HrTimeClock_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrTimesheetDay" ADD CONSTRAINT "HrTimesheetDay_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrAttendanceMark" ADD CONSTRAINT "HrAttendanceMark_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrCompOff" ADD CONSTRAINT "HrCompOff_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrLeaveRequest" ADD CONSTRAINT "HrLeaveRequest_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrPayslip" ADD CONSTRAINT "HrPayslip_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrLetter" ADD CONSTRAINT "HrLetter_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrPolicyAck" ADD CONSTRAINT "HrPolicyAck_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "HrPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrPolicyAck" ADD CONSTRAINT "HrPolicyAck_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrInterview" ADD CONSTRAINT "HrInterview_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrTask" ADD CONSTRAINT "HrTask_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrGoal" ADD CONSTRAINT "HrGoal_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HrReview" ADD CONSTRAINT "HrReview_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "HrEmployee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
