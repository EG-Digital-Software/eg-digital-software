import { api, uploadFile } from '../client';
import { putToBlob, type PickedFile, type UploadProgress } from '../tasks';

/** Upload tab (same API as the web Admin/Team portals): staff-only files stored against a client. */

export interface UploadCustomer {
  id: string;
  clientId: string;
  name: string;
  status: string;
  files: number;
}

export interface ClientUploadFile {
  id: string;
  fileName: string;
  url: string;
  size: number;
  contentType: string | null;
  uploadedById: string;
  uploadedByType: 'SUPER_ADMIN' | 'EMPLOYEE';
  uploadedByName: string;
  createdAt: string;
}

type UploadTarget = { direct: true; uploadUrl: string; url: string } | { direct: false };

export const uploadKeys = {
  customers: ['admin', 'client-uploads', 'customers'] as const,
  files: (customerId: string) => ['admin', 'client-uploads', 'files', customerId] as const,
};

export const uploadsApi = {
  customers: () => api.get<UploadCustomer[]>('/client-uploads/customers'),
  files: (customerId: string) => api.get<ClientUploadFile[]>(`/client-uploads/${customerId}/files`),
  remove: (customerId: string, fileId: string) => api.del<{ id: string }>(`/client-uploads/${customerId}/files/${fileId}`),

  /**
   * Upload one file of any size. In the cloud it goes straight to storage
   * (native upload, or 8 MB blocks for big videos) and never through the API;
   * against a local API it is sent as multipart.
   */
  upload: async (customerId: string, file: PickedFile, onProgress?: UploadProgress) => {
    const t = await api.post<UploadTarget>(`/client-uploads/${customerId}/upload-url`, { fileName: file.name });
    if (t.direct) {
      onProgress?.(0);
      const size = await putToBlob(t.uploadUrl, file, onProgress);
      const row = await api.post<ClientUploadFile>(`/client-uploads/${customerId}/files`, {
        upload: { url: t.url, fileName: file.name, size, contentType: file.mimeType || undefined },
      });
      onProgress?.(100);
      return row;
    }
    return uploadFile<ClientUploadFile>(`/client-uploads/${customerId}/files`, file.uri, {
      mimeType: file.mimeType || undefined,
    });
  },
};
