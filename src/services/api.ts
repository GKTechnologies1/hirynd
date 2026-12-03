import axios from 'axios';

const isProd = window.location.href.includes("hyrind.com") && !window.location.href.includes("staging.hyrind.com");
const isStaging = window.location.href.includes("staging.hyrind.com")

const PROD_URL = 'https://api.hyrind.com';
const STAGING_URL = 'https://api-staging.hyrind.com';
const LOCAL_URL = 'http://127.0.0.1:8000';

const DEFAULT_URL = isProd ? PROD_URL : isStaging ? STAGING_URL : LOCAL_URL;

const VITE_API_URL = DEFAULT_URL;
export const BACKEND_URL = VITE_API_URL.replace(/\/$/, "");
const API_BASE_URL = `${BACKEND_URL}/api`;

export const getFileUrl = (url: string | null | undefined): string => {
  if (!url) return "";

  // 1. If it's a direct MinIO/S3 URL containing the bucket name 'hyrind-files', proxy it through the backend
  if (url.includes('/hyrind-files/')) {
    const parts = url.split('/hyrind-files/');
    if (parts.length > 1) {
      const cleanPath = parts[1].split('?')[0]; // Strip query parameters like ?AWSAccessKeyId=...
      return `${BACKEND_URL}/media/${cleanPath}`;
    }
  }

  // 2. If it's an absolute URL pointing to a media path on another staging/prod host,
  // rewrite it to use the current BACKEND_URL so it loads correctly in local/current env
  if (url.startsWith("http")) {
    if (url.includes('/media/')) {
      const parts = url.split('/media/');
      if (parts.length > 1) {
        return `${BACKEND_URL}/media/${parts[1]}`;
      }
    }
    return url;
  }

  let path = url;
  // If the path doesn't start with /media/ and it's a relative path from Django,
  // we need to prepend /media/ for it to be served correctly.
  if (!path.startsWith("/media/") && !path.startsWith("media/")) {
    // If it's a relative path like "resumes/file.pdf" or "leads/resumes/file.pdf"
    path = path.startsWith("/") ? `/media${path}` : `/media/${path}`;
  } else if (path.startsWith("media/")) {
    path = `/${path}`;
  }

  return `${BACKEND_URL}${path}`;
};

export const getPreviewTargetUrl = (url: string | null | undefined): string => {
  if (!url) return "";

  // Clean URL to check extension (ignoring query parameters and hash)
  const cleanUrl = url.split('?')[0].split('#')[0].toLowerCase();
  const isOfficeDoc = cleanUrl.endsWith('.doc') ||
    cleanUrl.endsWith('.docx') ||
    cleanUrl.endsWith('.xls') ||
    cleanUrl.endsWith('.xlsx') ||
    cleanUrl.endsWith('.ppt') ||
    cleanUrl.endsWith('.pptx');

  if (isOfficeDoc) {
    return `/preview?url=${encodeURIComponent(url)}`;
  }

  return getFileUrl(url);
};



const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

// Attach JWT token to every request
// TODO(security): Token storage should be transitioned to HttpOnly cookies to comply with secure coding guidelines and prevent XSS retrieval.
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let isRefreshing = false;
let failedQueue: any[] = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

let refreshTimer: any = null;

export const setupProactiveRefresh = (token: string | null) => {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  if (!token) return;

  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const decoded = JSON.parse(jsonPayload);
    if (!decoded || !decoded.exp) return;

    const expiryTime = decoded.exp * 1000;
    const currentTime = Date.now();

    // Refresh 5 minutes before expiry
    const refreshLeadTime = 5 * 60 * 1000;
    const delay = expiryTime - currentTime - refreshLeadTime;

    if (delay > 0) {
      refreshTimer = setTimeout(async () => {
        const refresh = localStorage.getItem('refresh_token');
        if (refresh) {
          try {
            const { data } = await axios.post(
              `${API_BASE_URL}/auth/refresh/`,
              { refresh },
              { headers: { 'X-Background-Request': 'true' } }
            );
            localStorage.setItem('access_token', data.access);
            if (data.refresh) {
              localStorage.setItem('refresh_token', data.refresh);
            }
            setupProactiveRefresh(data.access);
          } catch (err: any) {
            // If backend returns 401 (inactivity expired), clear tokens and redirect.
            // Any other error: leave tokens in place so the next API call's 401
            // interceptor can handle it gracefully.
            if (err?.response?.status === 401) {
              localStorage.removeItem('access_token');
              localStorage.removeItem('refresh_token');
              localStorage.removeItem('last_activity_timestamp');
              const role = localStorage.getItem('cached_user_role') || '';
              localStorage.removeItem('cached_user_role');
              const path = window.location.pathname;
              if (role === 'admin' || role === 'finance_admin' || path.startsWith('/admin')) {
                window.location.href = '/admin-login';
              } else if (['recruiter', 'team_lead', 'team_manager'].includes(role) || path.startsWith('/recruiter')) {
                window.location.href = '/recruiter-login';
              } else {
                window.location.href = '/candidate-login';
              }
            }
          }
        }
      }, delay);
    } else if (currentTime < expiryTime) {
      // If delay <= 0 but token is still valid (e.g. background tab woke up), refresh immediately
      const refresh = localStorage.getItem('refresh_token');
      if (refresh) {
        axios.post(
          `${API_BASE_URL}/auth/refresh/`,
          { refresh },
          { headers: { 'X-Background-Request': 'true' } }
        ).then(({ data }) => {
          localStorage.setItem('access_token', data.access);
          if (data.refresh) localStorage.setItem('refresh_token', data.refresh);
          setupProactiveRefresh(data.access);
        }).catch((err: any) => {
          // Handle inactivity-expired 401 on wake-up refresh
          if (err?.response?.status === 401) {
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            localStorage.removeItem('last_activity_timestamp');
            const role = localStorage.getItem('cached_user_role') || '';
            localStorage.removeItem('cached_user_role');
            const path = window.location.pathname;
            if (role === 'admin' || role === 'finance_admin' || path.startsWith('/admin')) {
              window.location.href = '/admin-login';
            } else if (['recruiter', 'team_lead', 'team_manager'].includes(role) || path.startsWith('/recruiter')) {
              window.location.href = '/recruiter-login';
            } else {
              window.location.href = '/candidate-login';
            }
          }
        });
      }
    }
  } catch (e) {
    console.error("Failed to parse token for proactive refresh", e);
  }
};

// Also listen for tab focus to handle background tab sleeping
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const currentToken = localStorage.getItem('access_token');
      if (currentToken) {
        setupProactiveRefresh(currentToken);
      }
    }
  });
}

// Start proactive refresh on application load if token exists
const initialToken = localStorage.getItem('access_token');
if (initialToken) {
  setupProactiveRefresh(initialToken);
}

// Response interceptor for global error handling
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const originalRequest = error.config;

    // ── 401: Unauthorized (Token Refresh) ──
    if (status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;

      // Check if another tab or request already refreshed the token
      const currentToken = localStorage.getItem('access_token');
      const requestToken = originalRequest.headers.Authorization?.replace('Bearer ', '');
      if (currentToken && currentToken !== requestToken) {
        originalRequest.headers.Authorization = `Bearer ${currentToken}`;
        return api(originalRequest);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => {
            return Promise.reject(err);
          });
      }

      const refresh = localStorage.getItem('refresh_token');
      if (refresh) {
        isRefreshing = true;
        try {
          const isBackground = originalRequest.headers?.['X-Background-Request'] === 'true' ||
            originalRequest.headers?.['x-background-request'] === 'true';
          const refreshHeaders: Record<string, string> = {};
          if (isBackground) {
            refreshHeaders['X-Background-Request'] = 'true';
          }

          const { data } = await axios.post(
            `${API_BASE_URL}/auth/refresh/`,
            { refresh },
            { headers: refreshHeaders }
          );
          localStorage.setItem('access_token', data.access);
          if (data.refresh) {
            localStorage.setItem('refresh_token', data.refresh);
          }
          setupProactiveRefresh(data.access);
          originalRequest.headers.Authorization = `Bearer ${data.access}`;
          processQueue(null, data.access);
          isRefreshing = false;
          return api(originalRequest);
        } catch (refreshError: any) {
          processQueue(refreshError, null);
          isRefreshing = false;

          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');

          const currentPath = window.location.pathname;
          if (currentPath.startsWith('/recruiter-dashboard') || currentPath.startsWith('/recruiter')) {
            window.location.href = '/recruiter-login';
          } else if (currentPath.startsWith('/admin-dashboard') || currentPath.startsWith('/admin')) {
            window.location.href = '/admin-login';
          } else {
            window.location.href = '/candidate-login';
          }
        }
      }
    }

    // ── 404: Not Found ──
    // If an API call returns 404, we redirect to the NotFound page
    if (status === 404) {
      // Only redirect if it's a main resource request (GET)
      if (originalRequest.method === 'get') {
        window.location.href = '/404'; // React router catch-all will pick this up
      }
    }

    // ── 500+: Server Error ──
    // If the server crashes, we temporarily disable the hard redirect to /500
    // so that the actual API error can be inspected in the Network tab and handled by the component.
    if (status && status >= 500) {
      console.error('Server error intercepted:', error.response || error);
      // window.location.href = '/500';
    }

    return Promise.reject(error);
  }
);

export default api;

// ─── Auth ───
export const authApi = {
  register: (data: any) =>
    api.post('/auth/register/', data, data instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {}),
  login: (email: string, password: string) =>
    api.post('/auth/login/', { email, password }),
  logout: (reason?: string) => {
    const refresh = localStorage.getItem('refresh_token');
    const access = localStorage.getItem('access_token');
    // Use axios directly to bypass the 401 response interceptor — during
    // auto-logout the access token may already be expired and we don't want
    // the interceptor to trigger a token refresh cycle.
    return axios.post(`${API_BASE_URL}/auth/logout/`, {
      refresh,
      access,
      reason: reason || 'user_logout',
    }).catch(() => {
      // Swallow errors — logout cleanup will happen client-side regardless
    });
  },
  me: () => api.get('/auth/me/'),
  updateProfile: (data: Record<string, any>) => api.patch('/auth/profile/', data),
  changePassword: (data: { current_password: string; new_password: string; confirm_new_password: string }) =>
    api.post('/auth/change-password/', data),
  pendingApprovals: () => api.get('/auth/pending-approvals/'),
  requestPasswordReset: (email: string) => api.post('/auth/password-reset/', { email }),
  resetPassword: (data: any) => api.post('/auth/password-reset/confirm/', data),
  approveUser: (user_id: string, action: 'approved' | 'rejected') =>
    api.post('/auth/approve-user/', { user_id, action }),
  allUsers: (params?: { role?: string; roles?: string; eligible_for_assignment?: boolean | string; search?: string; page?: number; page_size?: number }) =>
    api.get('/auth/users/', { params }),
  getUser: (userId: string) => api.get(`/auth/users/${userId}/`),
  updateUser: (userId: string, data: Record<string, any>) => api.patch(`/auth/users/${userId}/`, data),
  deleteUser: (userId: string) => api.delete(`/auth/users/${userId}/`),
  analytics: () => api.get('/auth/analytics/'),
  submitContact: (data: any) =>
    api.post('/auth/contact/', data, data instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {}),
};

// ─── Candidates ───
export const candidatesApi = {
  me: (config?: any) => api.get('/candidates/me/', config),
  list: (paramsOrStatus?: string | { status?: string; search?: string; page?: number; page_size?: number; limit?: number }) => {
    const params = typeof paramsOrStatus === 'string'
      ? { status: paramsOrStatus }
      : paramsOrStatus || {};
    return api.get('/candidates/', { params });
  },
  detail: (id: string, config?: any) => api.get(`/candidates/${id}/`, config),
  update: (id: string, data: Record<string, any>) => api.patch(`/candidates/${id}/`, data),
  updateStatus: (id: string, status: string) => api.post(`/candidates/${id}/status/`, { status }),
  getIntake: (id: string, config?: any) => api.get(`/candidates/${id}/intake/`, config),
  interestedList: (search?: string) => api.get('/candidates/interested-candidates/', { params: search ? { search } : {} }),
  interestedDetail: (id: string) => api.get(`/candidates/interested-candidates/${id}/`),
  updateInterested: (id: string, data: Record<string, any>) => api.patch(`/candidates/interested-candidates/${id}/`, data),
  generalEnquiriesList: (params?: { status?: string; search?: string; page?: number; page_size?: number; ordering?: string }) =>
    api.get('/candidates/general-enquiries/', { params }),
  updateGeneralEnquiry: (id: string, data: Record<string, any>) =>
    api.patch(`/candidates/general-enquiries/${id}/`, data),
  deleteGeneralEnquiry: (id: string) =>
    api.delete(`/candidates/general-enquiries/${id}/`),
  submitIntake: (id: string, data: Record<string, any>) => api.post(`/candidates/${id}/intake/`, { data }),
  reopenIntake: (id: string) => api.post(`/candidates/${id}/intake/reopen/`),
  getRoles: (id: string, config?: any) => api.get(`/candidates/${id}/roles/`, config),
  reopenRoles: (id: string) => api.post(`/candidates/${id}/roles/reopen/`),
  addRole: (id: string, data: { role_title: string; description?: string; admin_note?: string; delete_proposed_role_id?: string; candidate_confirmed?: boolean }) =>
    api.post(`/candidates/${id}/roles/add/`, data),
  confirmRoles: (id: string, data: Record<string, any>) =>
    api.post(`/candidates/${id}/roles/confirm/`, data),
  getProposedRoles: (id: string, config?: any) => api.get(`/candidates/${id}/roles/proposed/`, config),
  deleteProposedRole: (id: string, roleId: string) => api.delete(`/candidates/${id}/roles/proposed/${roleId}/`),
  updateRole: (id: string, roleId: string, data: { role_title?: string; description?: string; candidate_confirmed?: boolean | null }) =>
    api.patch(`/candidates/${id}/roles/${roleId}/update/`, data),
  deleteRole: (id: string, roleId: string) =>
    api.delete(`/candidates/${id}/roles/${roleId}/delete/`),

  getCredentials: (id: string, config?: any) => api.get(`/candidates/${id}/credentials/`, config),
  upsertCredential: (id: string, data: Record<string, any>) =>
    api.post(`/candidates/${id}/credentials/upsert/`, { data }),
  getReferrals: (id: string, config?: any) => api.get(`/candidates/${id}/referrals/`, config),
  submitReferral: (id: string, data: Record<string, any>) =>
    api.post(`/candidates/${id}/referrals/`, data),
  getInterviews: (id: string, config?: any) => api.get(`/candidates/${id}/interviews/`, config),
  submitInterview: (id: string, data: Record<string, any>) =>
    api.post(`/candidates/${id}/interviews/`, data),
  updateInterview: (id: string, logId: string, data: Record<string, any>) =>
    api.patch(`/candidates/${id}/interviews/`, { id: logId, ...data }),
  getPlacement: (id: string) => api.get(`/candidates/${id}/placement/`),
  closePlacement: (id: string, data: Record<string, any>) =>
    api.post(`/candidates/${id}/placement/`, data),
  getPayments: (id: string) => api.get(`/candidates/${id}/payments/`),
  adminListReferrals: (config?: any) => api.get('/candidates/referrals/all/', config),
  updateReferral: (referralId: string, data: Record<string, any>) =>
    api.patch(`/candidates/referrals/${referralId}/update/`, data),
  activityReport: () => api.get('/candidates/admin/activity-report/'),
};

// ─── Recruiters ───
export const recruitersApi = {
  myCandidates: () => api.get('/recruiters/my-candidates/'),
  myAssignments: () => api.get('/recruiters/my-assignments/'),
  assignments: (candidateId: string, config?: any) => api.get(`/recruiters/${candidateId}/assignments/`, config),
  assign: (data: { candidate: string; recruiter: string; role_type: string }) =>
    api.post('/recruiters/assign/', data),
  unassign: (assignmentId: string) => api.post(`/recruiters/unassign/${assignmentId}/`),
  getDailyLogs: (candidateId: string, config?: any) => api.get(`/recruiters/${candidateId}/daily-logs/`, config),
  submitDailyLog: (candidateId: string, data: any) => api.post(`/recruiters/${candidateId}/daily-logs/`, data),
  getJobApplications: (candidateId: string, config?: any) => api.get(`/recruiters/${candidateId}/job-applications/`, config),
  submitJobApplications: (candidateId: string, data: any) => api.post(`/recruiters/${candidateId}/job-applications/`, data),
  getRoles: (id: string, config?: any) => api.get(`/candidates/${id}/roles/`, config),
  getCredentials: (id: string, config?: any) => api.get(`/candidates/${id}/credentials/`, config),
  createApplication: (payload: any) => {
    const candidateId = payload.candidate_id || payload.candidate;
    return api.post(`/recruiters/${candidateId}/job-applications/`, {
      job_links: [payload],
    });
  },
  updateJobStatus: (jobId: string, status: string) => api.post(`/recruiters/jobs/${jobId}/status/`, { status }),
  updateJobField: (jobId: string, data: Record<string, any>) => api.post(`/recruiters/jobs/${jobId}/status/`, data),
  deleteJobAlert: (jobId: string) => api.delete(`/recruiters/jobs/${jobId}/status/`),
  createJobAlert: (data: Record<string, any>) => api.post('/recruiters/public-job-alerts/', data),
  fetchJobDetails: (url: string) => api.post(`/recruiters/fetch-job-details/`, { url }),
  stats: (params?: { user_id?: string }) => api.get('/recruiters/stats/', { params }),
  getProfile: () => api.get('/recruiters/profile/'),
  updateProfile: (data: any) => api.patch('/recruiters/profile/', data),
  getBankDetails: () => api.get('/recruiters/bank-details/'),
  updateBankDetails: (data: any) => api.post('/recruiters/bank-details/', data),
  myTeam: () => api.get('/recruiters/my-team/'),
  getTeamMember: (userId: string) => api.get(`/recruiters/my-team/${userId}/`),
  updateTeamMember: (userId: string, data: any) => api.patch(`/recruiters/my-team/${userId}/`, data),
  getTeamMemberAssignments: (userId: string) => api.get(`/recruiters/my-team/${userId}/assignments/`),
  adminGetDetail: (userId: string) => api.get(`/recruiters/admin/profile/${userId}/`),
  adminUpdateProfile: (userId: string, data: any) => api.patch(`/recruiters/admin/profile/${userId}/`, data),
  adminGetAssignments: (userId: string) => api.get(`/recruiters/admin/profile/${userId}/assignments/`),
  uploadHighestDegreeCertificate: (fileId: string) =>
    api.patch('/recruiters/profile/', { highest_degree_certificate_id: fileId }),
  uploadGovernmentIdCard: (fileId: string) =>
    api.patch('/recruiters/profile/', { government_id_card_id: fileId }),
  uploadPanCard: (fileId: string) =>
    api.patch('/recruiters/profile/', { pan_card_id: fileId }),
  uploadBankPassbook: (fileId: string) =>
    api.patch('/recruiters/profile/', { bank_passbook_id: fileId }),
  getPublicJobAlerts: (params?: Record<string, any>, config?: any) => {
    if (params && (params.params || params.headers || params.cancelToken)) {
      return api.get('/recruiters/public-job-alerts/', params);
    }
    return api.get('/recruiters/public-job-alerts/', { params, ...config });
  },
  getJobAlertFilterOptions: () => api.get('/recruiters/public-job-alerts/filter-options/'),
};

// ─── Billing ───
export const billingApi = {
  // Subscription Plans catalogue
  listPlans: () => api.get('/billing/plans/'),
  createPlan: (data: Record<string, any>) => api.post('/billing/plans/create/', data),
  updatePlan: (planId: string, data: Record<string, any>) => api.patch(`/billing/plans/${planId}/`, data),
  deletePlan: (planId: string) => api.delete(`/billing/plans/${planId}/`),

  // Subscription Addons catalogue
  listAddons: () => api.get('/billing/addons/'),
  createAddon: (data: Record<string, any>) => api.post('/billing/addons/create/', data),
  updateAddon: (addonId: string, data: Record<string, any>) => api.patch(`/billing/addons/${addonId}/`, data),
  deleteAddon: (addonId: string) => api.delete(`/billing/addons/${addonId}/`),

  // Admin overviews
  allSubscriptions: (statusFilter?: string) =>
    api.get('/billing/subscriptions/', { params: statusFilter ? { status: statusFilter } : {} }),
  allPayments: (params?: { status?: string }) =>
    api.get('/billing/payments/all/', { params }),
  billingAlerts: () => api.get('/billing/alerts/'),
  billingAnalytics: () => api.get('/billing/analytics/'),
  ledgerReport: () => api.get('/billing/admin/ledger-report/'),

  // Per-candidate subscription
  subscription: (candidateId: string, config?: any) => api.get(`/billing/${candidateId}/subscription/`, config),
  assignPlan: (candidateId: string, data: { plan_id: string; amount?: number; admin_notes?: string; addons?: string[] }) =>
    api.post(`/billing/${candidateId}/subscription/assign/`, data),
  assignAddon: (candidateId: string, data: { addon_id: string; amount?: number; admin_notes?: string; activate_immediately?: boolean }) =>
    api.post(`/billing/${candidateId}/addon/assign/`, data),
  updateSubscription: (candidateId: string, data: Record<string, any>) =>
    api.patch(`/billing/${candidateId}/subscription/update/`, data),
  addAddonToSubscription: (candidateId: string, addon_id: string) =>
    api.post(`/billing/${candidateId}/subscription/addon/`, { addon_id }),

  // Razorpay checkout (subscription-level)
  createOrder: (candidateId: string) =>
    api.post(`/billing/${candidateId}/payment/create-order/`),
  verifyPayment: (candidateId: string, data: Record<string, any>) =>
    api.post(`/billing/${candidateId}/payment/verify/`, data),

  // Razorpay checkout for individual pending billing.Payment records
  initiatePayment: (candidateId: string, paymentId: string) =>
    api.post(`/billing/${candidateId}/payments/${paymentId}/pay/`),
  verifyIndividualPayment: (candidateId: string, paymentId: string, data: Record<string, any>) =>
    api.post(`/billing/${candidateId}/payments/${paymentId}/verify/`, data),

  // Payment history
  payments: (candidateId: string, config?: any) => api.get(`/billing/${candidateId}/payments/`, config),
  recordPayment: (candidateId: string, data: Record<string, any>) =>
    api.post(`/billing/${candidateId}/payments/record/`, data),
  updatePayment: (paymentId: string, data: Record<string, any>) =>
    api.patch(`/billing/payments/${paymentId}/manage/`, data),
  deletePayment: (paymentId: string) =>
    api.delete(`/billing/payments/${paymentId}/manage/`),
  invoices: (candidateId: string) => api.get(`/billing/${candidateId}/invoices/`),
  updateInvoice: (invoiceId: string, data: Record<string, any>) =>
    api.patch(`/billing/invoices/${invoiceId}/update/`, data),

  // New endpoints for Frontend Candidate Billing
  candidateOverview: (candidateId: string) => api.get(`/billing/${candidateId}/overview/`),
  downloadInvoice: (invoiceId: string) =>
    api.get(`/billing/invoices/${invoiceId}/download/`, { responseType: 'blob' }),

  // Legacy compat — used by AdminBillingTab manual form
  createSubscription: (candidateId: string, data: Record<string, any>) =>
    api.post(`/billing/${candidateId}/subscription/create/`, data),
};


// ─── Audit ───
export const auditApi = {
  globalLogs: (params?: string | { action?: string; date_from?: string; date_to?: string }) => {
    if (typeof params === 'string') {
      return api.get('/audit/', { params: { action: params } });
    }
    return api.get('/audit/', { params });
  },
  candidateLogs: (candidateId: string, params?: { action?: string; date_from?: string; date_to?: string }) =>
    api.get(`/audit/${candidateId}/`, { params }),
};

// ─── Notifications ───
export const notificationsApi = {
  list: (unreadOnly?: boolean, config?: any) => api.get('/notifications/', { params: unreadOnly ? { unread: 'true' } : {}, ...config }),
  markRead: (id: string) => api.post(`/notifications/${id}/read/`),
};

// ─── Files ───
export const filesApi = {
  upload: (file: File, fileType: string) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('file_type', fileType);
    return api.post('/files/upload/', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  getDownloadUrl: (fileId: string) => api.get(`/files/${fileId}/download/`),
};

// ─── Chat ───
export const chatApi = {
  myRooms: (config?: any) => api.get('/chat/rooms/', config),
  roomMessages: (roomId: string, config?: any) => api.get(`/chat/rooms/${roomId}/messages/`, config),
  sendMessage: (roomId: string, message_text: string, attachment_url?: string) =>
    api.post(`/chat/rooms/${roomId}/send/`, { message_text, attachment_url }),
};

// ─── Jobs & Submissions ───
export const jobsApi = {
  list: (params?: { status?: string; employment_type?: string; search?: string; page?: number; page_size?: number }) =>
    api.get('/jobs/', { params }),
  create: (data: Record<string, any>) => api.post('/jobs/create/', data),
  get: (jobId: string) => api.get(`/jobs/${jobId}/`),
  update: (jobId: string, data: Record<string, any>) => api.patch(`/jobs/${jobId}/`, data),
  delete: (jobId: string) => api.delete(`/jobs/${jobId}/`),
  stats: () => api.get('/jobs/stats/'),

  // Submissions
  listSubmissions: (params?: { job?: string; candidate?: string; status?: string; search?: string; page?: number; page_size?: number }, config?: any) =>
    api.get('/jobs/submissions/', { params, ...config }),
  createSubmission: (data: { job: string; candidate: string; notes?: string }) =>
    api.post('/jobs/submissions/create/', data),
  updateSubmission: (submissionId: string, data: Record<string, any>) =>
    api.patch(`/jobs/submissions/${submissionId}/`, data),
  deleteSubmission: (submissionId: string) =>
    api.delete(`/jobs/submissions/${submissionId}/`),
};

// ─── Reviews ───
export const reviewsApi = {
  getMine: () => api.get('/reviews/me/'),
  createOrUpdateMine: (data: { rating: number; review_text: string; job_title?: string; image_url?: string }) =>
    api.post('/reviews/me/', data),
  listAdmin: () => api.get('/reviews/admin/'),
  manageAdmin: (id: string, data: { is_approved?: boolean }) =>
    api.patch(`/reviews/admin/${id}/`, data),
  deleteAdmin: (id: string) => api.delete(`/reviews/admin/${id}/`),
  listPublic: () => api.get('/reviews/public/'),
};

// ─── Analytics ───
export const analyticsApi = {
  trackPageView: (data: Record<string, any>) => api.post('/analytics/track/', data, { headers: { 'X-Background-Request': 'true' } }),
  getDashboardStats: (range: string) => api.get('/analytics/dashboard/', { params: { range } }),
};

// ─── Job Scraper ───
export const jobScraperApi = {
  roles: (limit?: number) => api.get('/admin/job-scraper/roles/', { params: limit ? { limit } : {} }),
  companies: (params?: {
    search?: string;
    grade?: string;
    min_score?: number;
    min_filings?: number;
    ordering?: string;
    page?: number;
    page_size?: number;
  }) => api.get('/admin/job-scraper/companies/', { params }),
  companyVisaDetail: (id: number | string) =>
    api.get(`/admin/job-scraper/companies/${id}/visa-details/`),
  run: (data: {
    roles: { role: string; limit: number }[];
    companies?: string[];
    sources?: string[];
    mode?: 'STANDARD' | 'VISA_FILTERED';
    minimum_score?: number;
  }) => api.post('/admin/job-scraper/run/', data),
  executions: (params?: { status?: string; trigger_type?: string; page?: number; page_size?: number }) =>
    api.get('/admin/job-scraper/executions/', { params }),
  executionDetail: (id: string) => api.get(`/admin/job-scraper/executions/${id}/`),
  sessionReport: (id: string) => api.get(`/admin/job-scraper/executions/${id}/report/`),
  rolesBreakdown: (id: string) => api.get(`/admin/job-scraper/executions/${id}/roles/`),
  distribution: (id: string) => api.get(`/admin/job-scraper/executions/${id}/distribution/`),
  assign: (id: string, data: { recruiter_ids: string[]; role_names?: string[]; job_ids?: string[]; notes?: string }) =>
    api.post(`/admin/job-scraper/executions/${id}/assign/`, data),
  costReports: (params?: { date_from?: string; date_to?: string; portal?: string; role?: string; initiated_by?: string; refresh?: boolean }) =>
    api.get('/admin/job-scraper/cost-reports/', { params }),
  reconcileCosts: (execution_id?: string) =>
    api.post('/admin/job-scraper/cost-reports/reconcile/', execution_id ? { execution_id } : {}),
  quota: () => api.get('/admin/job-scraper/quota/'),
};

// ─── Job Discovery (Dashboard A - Global View) ───
export const jobDiscoveryApi = {
  statistics: () => api.get('/admin/job-discovery/statistics/'),
  jobs: (params?: {
    search?: string;
    role?: string;
    company?: string;
    source?: string;
    visa_grade?: string;
    min_score?: number | string;
    max_score?: number | string;
    h1b_only?: boolean | string;
    direct_only?: boolean | string;
    exclude_easy_apply?: boolean | string;
    experience?: string;
    review_status?: string;
    is_remote?: boolean | string;
    location?: string;
    is_duplicate?: boolean | string;
    restriction?: string;
    date_from?: string;
    date_to?: string;
    ordering?: string;
    page?: number;
    page_size?: number;
  }) => api.get('/admin/job-discovery/jobs/', { params }),
  jobDetail: (id: string) => api.get(`/admin/job-discovery/jobs/${id}/`),
  reviewJob: (id: string, data: { review_status: string; review_notes?: string }) =>
    api.patch(`/admin/job-discovery/jobs/${id}/review/`, data),
  filters: () => api.get('/admin/job-discovery/filters/'),
  approveForJobManagement: (id: string, data: { candidate_id?: string; create_job_opening?: boolean; notes?: string }) =>
    api.post(`/admin/job-discovery/jobs/${id}/approve-for-job-management/`, data),
};

// ─── Recruiter Job Discovery (Dashboard B - Personalized View) ───
export const recruiterJobDiscoveryApi = {
  statistics: (params?: { experience_match?: 'strict' | 'all' }) =>
    api.get('/recruiter/job-discovery/statistics/', { params }),
  jobs: (params?: {
    search?: string;
    candidate_id?: string;
    role?: string;
    source?: string;
    visa_grade?: string;
    status?: string;
    min_score?: number | string;
    max_score?: number | string;
    h1b_only?: boolean | string;
    direct_only?: boolean | string;
    exclude_easy_apply?: boolean | string;
    experience_match?: 'strict' | 'all';
    experience?: string;
    is_remote?: boolean | string;
    location?: string;
    restriction?: string;
    date_from?: string;
    date_to?: string;
    ordering?: string;
    page?: number;
    page_size?: number;
    is_duplicate?: boolean | string;
  }) => api.get('/recruiter/job-discovery/jobs/', { params }),
  jobDetail: (id: string) => api.get(`/recruiter/job-discovery/jobs/${id}/`),
  filters: () => api.get('/recruiter/job-discovery/filters/'),
  markApplied: (id: string, data: { candidate_id: string; notes?: string }) =>
    api.post(`/recruiter/job-discovery/jobs/${id}/mark-applied/`, data),
  dismissJob: (id: string, data: { candidate_id: string; reason: string; comments?: string }) =>
    api.post(`/recruiter/job-discovery/jobs/${id}/dismiss/`, data),
  restoreJob: (id: string, data: { candidate_id: string }) =>
    api.post(`/recruiter/job-discovery/jobs/${id}/restore/`, data),
  rejectJob: (id: string, data: { candidate_id: string; reason: string }) =>
    api.post(`/recruiter/job-discovery/jobs/${id}/reject/`, data),
};

// ─── Employer Intelligence & Discovery (Admin) ───
export const employerDiscoveryApi = {
  list: (params?: {
    search?: string;
    industry?: string;
    location?: string;
    grade?: string;
    has_placements?: boolean | string;
    has_h1b?: boolean | string;
    has_lca?: boolean | string;
    verification_status?: string;
    role?: string;
    date_from?: string;
    date_to?: string;
    ordering?: string;
    page?: number;
    page_size?: number;
  }) => api.get('/admin/employers/', { params }),
  statistics: () => api.get('/admin/employers/statistics/'),
  detail: (id: number | string) => api.get(`/admin/employers/${id}/`),
  update: (id: number | string, data: Record<string, any>) => api.patch(`/admin/employers/${id}/`, data),
  create: (data: Record<string, any>) => api.post('/admin/employers/create/', data),
  placements: (id: number | string) => api.get(`/admin/employers/${id}/placements/`),
  addPlacement: (id: number | string, data: Record<string, any>) => api.post(`/admin/employers/${id}/placements/`, data),
  contacts: (id: number | string) => api.get(`/admin/employers/${id}/contacts/`),
  addContact: (id: number | string, data: Record<string, any>) => api.post(`/admin/employers/${id}/contacts/`, data),
  deleteContact: (id: number | string, contactId: number | string) => api.delete(`/admin/employers/${id}/contacts/${contactId}/`),
};

