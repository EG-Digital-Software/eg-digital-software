import { api } from './client';
import type { ApiEnvelope, LicenceRow } from '@/types';

export interface EmployeeDashboard {
  customers: number;
  activeCustomers: number;
  expiringLicences: number;
  expiredLicences: number;
  lowStock: number;
}

export const employeeApi = {
  dashboard: async () =>
    (await api.get<ApiEnvelope<EmployeeDashboard>>('/employee/dashboard')).data.data,
  licences: async () =>
    (await api.get<ApiEnvelope<LicenceRow[]>>('/employee/licences')).data.data,
  /** Admin tabs and sub-tabs granted to this team member through their roles, with levels. */
  access: async () =>
    (await api.get<ApiEnvelope<{ tabs: string[]; access: Record<string, 'view' | 'edit'> }>>('/employee/access')).data
      .data,
};
