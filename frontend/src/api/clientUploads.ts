import { api } from './client';
import { describeUploadError, uploadToBlob } from '@/lib/directUpload';
import type { ApiEnvelope } from '@/types';

/** Upload tab (Admin + Team portals): staff-only files stored against a client. */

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

const unwrap = <T>(p: Promise<{ data: ApiEnvelope<T> }>) => p.then((r) => r.data.data);

export const clientUploadsApi = {
  customers: () => unwrap<UploadCustomer[]>(api.get('/client-uploads/customers')),
  files: (customerId: string) => unwrap<ClientUploadFile[]>(api.get(`/client-uploads/${customerId}/files`)),
  remove: (customerId: string, fileId: string) => unwrap<{ id: string }>(api.delete(`/client-uploads/${customerId}/files/${fileId}`)),

  /**
   * Upload one file of any size. In the cloud it goes straight to storage in
   * blocks (never through the API, so no timeout or size cap); locally it is
   * sent to the API as multipart.
   */
  upload: async (customerId: string, file: File, onProgress?: (percent: number) => void) => {
    const target = await unwrap<UploadTarget>(api.post(`/client-uploads/${customerId}/upload-url`, { fileName: file.name }));
    if (target.direct) {
      try {
        await uploadToBlob(target.uploadUrl, file, (loaded) =>
          onProgress?.(Math.min(99, Math.round((loaded / (file.size || 1)) * 100)))
        );
      } catch (err) {
        throw new Error(`Could not upload "${file.name}": ${describeUploadError(err)}. Please try again.`);
      }
      const upload = { url: target.url, fileName: file.name, size: file.size, contentType: file.type || undefined };
      const row = await unwrap<ClientUploadFile>(api.post(`/client-uploads/${customerId}/files`, { upload }));
      onProgress?.(100);
      return row;
    }
    const form = new FormData();
    form.append('file', file);
    return unwrap<ClientUploadFile>(
      api.post(`/client-uploads/${customerId}/files`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 0,
        onUploadProgress: (e) => onProgress?.(Math.min(100, Math.round((e.loaded / (e.total || file.size || 1)) * 100))),
      })
    );
  },
};
