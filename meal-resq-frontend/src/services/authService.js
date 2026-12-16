import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppConstants } from '../utils/constants';

const STORAGE_RESET_VERSION = '2026-12-09-clean-1';

let memoryToken = null;
let memoryUser = null;
let registeredUsersList = [];
let userLoginLogs = [];
let resetAppliedPromise = null;

export async function ensureCleanLocalStorageReset() {
  if (resetAppliedPromise) return resetAppliedPromise;
  resetAppliedPromise = (async () => {
    try {
      let currentVer = null;
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        currentVer = localStorage.getItem('meal_resq_reset_v');
      } else if (AsyncStorage) {
        currentVer = await AsyncStorage.getItem('meal_resq_reset_v');
      }

      if (currentVer !== STORAGE_RESET_VERSION) {
        memoryToken = null;
        memoryUser = null;
        registeredUsersList = [];
        userLoginLogs = [];
        const keys = [
          'registered_users_db',
          'user_login_logs_db',
          'user_data',
          'jwt_token',
          'meal_resq_donations_db',
          'meal_resq_deleted_donations_db',
          'meal_resq_notifs_db',
          'meal_resq_deleted_notifs_db',
          'meal_resq_chats_db',
          'meal_resq_community_chats_db',
          'meal_resq_comm_last_seen_ts',
        ];
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          keys.forEach((k) => localStorage.removeItem(k));
          localStorage.setItem('meal_resq_reset_v', STORAGE_RESET_VERSION);
        }
        if (AsyncStorage) {
          await Promise.all(keys.map((k) => AsyncStorage.removeItem(k).catch(() => {})));
          await AsyncStorage.setItem('meal_resq_reset_v', STORAGE_RESET_VERSION).catch(() => {});
        }
      }
    } catch (e) {}
  })();
  return resetAppliedPromise;
}

if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
  try {
    if (localStorage.getItem('meal_resq_reset_v') !== STORAGE_RESET_VERSION) {
      [
        'registered_users_db',
        'user_login_logs_db',
        'user_data',
        'jwt_token',
        'meal_resq_donations_db',
        'meal_resq_deleted_donations_db',
        'meal_resq_notifs_db',
        'meal_resq_deleted_notifs_db',
        'meal_resq_chats_db',
        'meal_resq_community_chats_db',
      ].forEach((k) => localStorage.removeItem(k));
      localStorage.setItem('meal_resq_reset_v', STORAGE_RESET_VERSION);
    }
  } catch (e) {}
}


async function loadLoginLogsFromStorage() {
  await ensureCleanLocalStorageReset();
  try {
    let raw = null;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      raw = localStorage.getItem('user_login_logs_db');
    } else if (AsyncStorage) {
      raw = await AsyncStorage.getItem('user_login_logs_db');
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) userLoginLogs = parsed;
    }
  } catch (e) {}
  return userLoginLogs;
}

async function recordUserLogin(userObj) {
  if (!userObj) return;
  await loadLoginLogsFromStorage();
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const dateStr = now.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });

  const logEntry = {
    id: Date.now() + Math.random(),
    name: userObj.name || userObj.username || 'User',
    email: userObj.email || 'user@mealresq.org',
    role: userObj.role || 'user',
    timeStr: timeStr,
    dateStr: dateStr,
    timestamp: now.getTime(),
  };

  userLoginLogs.unshift(logEntry);
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem('user_login_logs_db', JSON.stringify(userLoginLogs));
    } else if (AsyncStorage) {
      await AsyncStorage.setItem('user_login_logs_db', JSON.stringify(userLoginLogs));
    }
  } catch (e) {}
}

async function syncBackendUsers() {
  try {
    const res = await fetchWithFallback('/api/v1/auth/sync-users');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        if (data.length === 0) {
          registeredUsersList = [];
          userLoginLogs = [];
          memoryToken = null;
          memoryUser = null;
          if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
            localStorage.removeItem('registered_users_db');
            localStorage.removeItem('user_login_logs_db');
            localStorage.removeItem('user_data');
            localStorage.removeItem('jwt_token');
          }
          if (AsyncStorage) {
            AsyncStorage.removeItem('registered_users_db').catch(() => {});
            AsyncStorage.removeItem('user_login_logs_db').catch(() => {});
            AsyncStorage.removeItem('user_data').catch(() => {});
            AsyncStorage.removeItem('jwt_token').catch(() => {});
          }
        } else {
          const prevList = Array.isArray(registeredUsersList) ? registeredUsersList : [];
          const freshList = [];
          data.forEach(remoteUser => {
            const rEmail = (remoteUser.email || '').trim().toLowerCase();
            const rRole = (remoteUser.role || 'donor').trim().toLowerCase();
            if (!rEmail) return;
            const prevMatch = prevList.find(
              u => (u.email || '').trim().toLowerCase() === rEmail && (u.role || '').trim().toLowerCase() === rRole
            );
            freshList.push({
              ...remoteUser,
              role: rRole,
              password: (prevMatch && !prevMatch.isRemotePlaceholder && prevMatch.password) ? prevMatch.password : '',
              isRemotePlaceholder: !(prevMatch && !prevMatch.isRemotePlaceholder && prevMatch.password),
            });
          });
          registeredUsersList = freshList;
          if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
            localStorage.setItem('registered_users_db', JSON.stringify(registeredUsersList));
          } else if (AsyncStorage) {
            AsyncStorage.setItem('registered_users_db', JSON.stringify(registeredUsersList)).catch(() => {});
          }
        }
      }
    }
  } catch (e) {}
}



async function getRegisteredUsers() {
  await ensureCleanLocalStorageReset();
  try {
    let raw = null;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      raw = localStorage.getItem('registered_users_db');
    } else if (AsyncStorage) {
      raw = await AsyncStorage.getItem('registered_users_db');
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        registeredUsersList = parsed;
      }
    } else {
      registeredUsersList = [];
    }
  } catch (e) {}

  await syncBackendUsers();
  return registeredUsersList;
}



async function saveRegisteredUser(account) {
  const list = await getRegisteredUsers();
  const cleanEmail = (account.email || '').trim().toLowerCase();
  const cleanUsername = (account.username || '').trim().toLowerCase();
  const cleanRole = (account.role || 'donor').trim().toLowerCase();

  const existingIndex = list.findIndex(
    (u) => (u.email || '').trim().toLowerCase() === cleanEmail && (u.role || 'donor').trim().toLowerCase() === cleanRole
  );

  if (existingIndex === -1) {
    list.push({
      ...account,
      email: cleanEmail,
      role: cleanRole,
      password: account.password || '',
      isRemotePlaceholder: !account.password,
    });
  } else if (account.password) {
    list[existingIndex] = {
      ...list[existingIndex],
      ...account,
      email: cleanEmail,
      role: cleanRole,
      password: account.password,
      isRemotePlaceholder: false,
    };
  }

  registeredUsersList = list;
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem('registered_users_db', JSON.stringify(list));
    } else if (AsyncStorage) {
      await AsyncStorage.setItem('registered_users_db', JSON.stringify(list));
    }
  } catch (e) {}
}

function formatErrorMessage(detail, fallback) {
  if (!detail) return fallback;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map(item => (typeof item === 'object' && item !== null ? item.msg || JSON.stringify(item) : String(item))).join('; ');
  }
  if (typeof detail === 'object' && detail !== null) {
    return detail.msg || JSON.stringify(detail);
  }
  return String(detail);
}

// Multi-endpoint fast parallel fallback fetch helper (<1 second response)
export async function fetchWithFallback(endpointPath, options = {}) {
  const primaryBase = AppConstants.baseUrl;

  // Step 1: Try primary URL first with 2500ms timeout
  if (primaryBase) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const response = await fetch(`${primaryBase}${endpointPath}`, { ...options, signal: controller.signal });
      clearTimeout(timeoutId);
      if (response && (response.ok || response.status < 500)) {
        return response;
      }
    } catch (e) {}
  }

  // Step 2: Parallel fetch across all unique fallback URLs
  const baseUrls = [AppConstants.baseUrl, ...AppConstants.fallbackUrls];
  const uniqueUrls = [...new Set(baseUrls.filter(Boolean))];

  const fetchPromises = uniqueUrls.map(async (base) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetch(`${base}${endpointPath}`, { ...options, signal: controller.signal });
      clearTimeout(timeoutId);
      if (response && (response.ok || response.status < 500)) {
        AppConstants.baseUrl = base; // Cache winning fast server URL
        return response;
      }
      throw new Error(`Server ${base} returned status ${response?.status}`);
    } catch (err) {
      clearTimeout(timeoutId);
      throw err;
    }
  });

  if (typeof Promise.any === 'function') {
    try {
      return await Promise.any(fetchPromises);
    } catch (e) {}
  }

  // Fallback sequential if Promise.any unavailable
  for (const p of fetchPromises) {
    try {
      const res = await p;
      if (res) return res;
    } catch (e) {}
  }

  throw new Error('Network request failed across all host URLs.');
}





export const authService = {
  async getUserLoginLogs() {
    return await loadLoginLogsFromStorage();
  },

  async getAllRegisteredUsers() {
    return await getRegisteredUsers();
  },

  async getToken() {
    await ensureCleanLocalStorageReset();
    if (memoryToken) return memoryToken;

    try {
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        memoryToken = localStorage.getItem('jwt_token');
      } else if (AsyncStorage) {
        memoryToken = await AsyncStorage.getItem('jwt_token');
      }
    } catch (e) {
      console.warn('Storage read token error:', e);
    }
    return memoryToken;
  },

  getStoredUserSync() {
    return memoryUser;
  },

  getUserCreatedAtMsSync(email = null, role = null) {
    const cleanEmail = String(email || memoryUser?.email || '').trim().toLowerCase();
    const cleanRole = String(role || memoryUser?.role || '').trim().toLowerCase();
    if (memoryUser && (!cleanEmail || (memoryUser.email || '').trim().toLowerCase() === cleanEmail) && (!cleanRole || (memoryUser.role || '').trim().toLowerCase() === cleanRole)) {
      if (typeof memoryUser.created_at_ms === 'number' && !isNaN(memoryUser.created_at_ms)) {
        return memoryUser.created_at_ms;
      }
    }
    const pool = Array.isArray(registeredUsersList) ? registeredUsersList : [];
    const match = pool.find(
      u => u && (u.email || '').trim().toLowerCase() === cleanEmail && (!cleanRole || (u.role || '').trim().toLowerCase() === cleanRole)
    );
    if (match && typeof match.created_at_ms === 'number' && !isNaN(match.created_at_ms)) {
      return match.created_at_ms;
    }
    return 0;
  },

  getUserProfileImageSync(email = null, role = null, name = null) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanRole = String(role || '').trim().toLowerCase();
    const cleanName = String(name || '').trim().toLowerCase();
    const pool = [...(Array.isArray(registeredUsersList) ? registeredUsersList : [])];
    if (memoryUser) pool.unshift(memoryUser);

    if (cleanEmail && cleanRole) {
      const exact = pool.find(
        u => u && (u.email || '').trim().toLowerCase() === cleanEmail && (u.role || '').trim().toLowerCase() === cleanRole && u.profile_image
      );
      if (exact?.profile_image) return exact.profile_image;
    }
    if (cleanEmail) {
      const byEmail = pool.find(u => u && (u.email || '').trim().toLowerCase() === cleanEmail && u.profile_image);
      if (byEmail?.profile_image) return byEmail.profile_image;
    }
    if (cleanName && cleanRole) {
      const byNameRole = pool.find(
        u => u && (u.name || '').trim().toLowerCase() === cleanName && (u.role || '').trim().toLowerCase() === cleanRole && u.profile_image
      );
      if (byNameRole?.profile_image) return byNameRole.profile_image;
    }
    if (cleanName) {
      const byName = pool.find(u => u && (u.name || '').trim().toLowerCase() === cleanName && u.profile_image);
      if (byName?.profile_image) return byName.profile_image;
    }
    return null;
  },

  async getCurrentUser() {
    await ensureCleanLocalStorageReset();
    if (!memoryUser) {
      try {
        let raw = null;
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          raw = localStorage.getItem('user_data');
        } else if (AsyncStorage) {
          raw = await AsyncStorage.getItem('user_data');
        }
        if (raw) {
          memoryUser = JSON.parse(raw);
        }
      } catch (e) {
        console.warn('Storage read user error:', e);
      }
    }

    return memoryUser;
  },

  async getStoredUser() {
    return this.getCurrentUser();
  },

  async updateStoredUser(updatedUser) {
    memoryUser = { ...(memoryUser || {}), ...updatedUser };
    try {
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        localStorage.setItem('user_data', JSON.stringify(memoryUser));
      } else if (AsyncStorage) {
        await AsyncStorage.setItem('user_data', JSON.stringify(memoryUser));
      }
    } catch (e) {
      console.warn('Storage update user error:', e);
    }

    try {
      fetchWithFallback('/api/v1/auth/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(memoryToken ? { Authorization: `Bearer ${memoryToken}` } : {}),
          ...(memoryUser?.email ? { 'X-User-Email': memoryUser.email } : {}),
          ...(memoryUser?.role ? { 'X-User-Role': String(memoryUser.role).trim().toLowerCase() } : {}),
        },
        body: JSON.stringify({
          name: memoryUser.name,
          phone: memoryUser.phone,
          address: memoryUser.address,
          profile_image: memoryUser.profile_image !== undefined ? memoryUser.profile_image : null,
        }),
      }).catch(() => {});
    } catch (e) {}

    return memoryUser;
  },


  async isEmailRegistered(email, role) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanRole = (role || '').trim().toLowerCase();
    if (!cleanEmail) return false;

    const list = await getRegisteredUsers();
    const existsLocal = list.some(
      (u) => (u.email || '').trim().toLowerCase() === cleanEmail && (!cleanRole || (u.role || '').trim().toLowerCase() === cleanRole)
    );
    if (existsLocal) return true;

    try {
      const roleParam = cleanRole ? `&role=${encodeURIComponent(cleanRole)}` : '';
      const res = await fetchWithFallback(`/api/v1/auth/check-email?email=${encodeURIComponent(cleanEmail)}${roleParam}`);
      if (res.ok) {
        const data = await res.json();
        return !!data.exists;
      }
    } catch (e) {}

    return false;
  },

  async login(loginId, password, role) {
    const cleanId = (loginId || '').trim().toLowerCase();
    const cleanRole = (role || 'donor').trim().toLowerCase();

    // Dedicated System Admin Credentials Check (only when logging in as Admin)
    if (cleanRole === 'admin') {
      if (cleanId === 'chilakalanagireddy141@gmail.com' && password === 'reddy143*') {
        const adminUser = {
          id: 9999,
          name: 'System Admin (Nagi Reddy)',
          username: 'admin_nagireddy',
          email: 'chilakalanagireddy141@gmail.com',
          role: 'admin',
          phone: '+91 8688294029',
          address: 'System Admin HQ',
        };
        memoryToken = 'mock_jwt_token_admin_nagireddy';
        memoryUser = adminUser;
        await this.updateStoredUser(adminUser);
        await saveRegisteredUser({ ...adminUser, password: 'reddy143*' });
        await recordUserLogin(adminUser);
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          localStorage.setItem('jwt_token', memoryToken);
        }
        return { success: true, user: adminUser };
      } else {
        return {
          success: false,
          message: '⚠️ Invalid System Admin credentials! System Admin login requires email: chilakalanagireddy141@gmail.com and password: reddy143*',
        };
      }
    }

    try {
      const response = await fetchWithFallback('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login_id: loginId, password, role: cleanRole }),
      });

      const data = await response.json();
      if (response.ok) {
        memoryToken = data.access_token;
        const resolvedCreatedAtMs = typeof data.created_at_ms === 'number' ? data.created_at_ms : (this.getUserCreatedAtMsSync(data.email, data.role) || null);
        memoryUser = {
          id: data.user_id,
          name: data.name,
          username: data.username,
          email: data.email,
          role: data.role,
          phone: data.phone || '+91 9876543210',
          address: data.address || 'Bavani Homes',
          profile_image: data.profile_image || null,
          created_at: data.created_at || null,
          created_at_ms: resolvedCreatedAtMs,
        };

        await this.updateStoredUser(memoryUser);
        await saveRegisteredUser(memoryUser);
        await recordUserLogin(memoryUser);
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          localStorage.setItem('jwt_token', memoryToken);
        } else if (AsyncStorage) {
          await AsyncStorage.setItem('jwt_token', memoryToken);
        }

        return { success: true, user: memoryUser, token: memoryToken };
      } else {
        return {
          success: false,
          message: formatErrorMessage(data.detail, '⚠️ Authentication failed. Please check your credentials.'),
        };
      }
    } catch (err) {
      console.warn('Network login fallback note:', err);
    }

    // OFFLINE FALLBACK - Load up to date registered users list
    const list = await getRegisteredUsers();

    const registeredAccountForRole = list.find(
      (u) => ((u.email || '').trim().toLowerCase() === cleanId || (u.username || '').trim().toLowerCase() === cleanId) &&
             ((u.role || '').trim().toLowerCase() === cleanRole)
    );
    const registeredAccountAnyRole = list.find(
      (u) => (u.email || '').trim().toLowerCase() === cleanId || (u.username || '').trim().toLowerCase() === cleanId
    );

    if (registeredAccountAnyRole && !registeredAccountForRole) {
      const roleLabels = {
        donor: 'Food Donor',
        ngo: 'NGO / Shelter',
        volunteer: 'Volunteer / Driver',
        needer: 'Person in Need',
        admin: 'System Admin',
      };
      const registeredLabel = roleLabels[registeredAccountAnyRole.role] || registeredAccountAnyRole.role;
      const targetLabel = roleLabels[cleanRole] || cleanRole;
      return {
        success: false,
        message: `⚠️ Account not registered as '${targetLabel}'! This email is signed up as '${registeredLabel}'. Please sign up as '${targetLabel}' first before signing in.`,
      };
    }

    if (registeredAccountForRole) {
      if (registeredAccountForRole.isRemotePlaceholder || !registeredAccountForRole.password) {
        return {
          success: false,
          message: '⚠️ Unable to verify credentials while server is unreachable. Please start/connect to the backend server to sign in.',
        };
      }
      if (registeredAccountForRole.password !== password) {
        return {
          success: false,
          message: '⚠️ Incorrect password! Please check your password and try again.',
        };
      }
      memoryToken = 'token_' + Date.now();
      memoryUser = {
        ...registeredAccountForRole,
        role: cleanRole,
      };
      await this.updateStoredUser(memoryUser);
      await recordUserLogin(memoryUser);
      return { success: true, user: memoryUser, token: memoryToken };
    }

    const roleLabels = {
      donor: 'Food Donor',
      ngo: 'NGO / Charity',
      volunteer: 'Volunteer Dispatch',
      needer: 'Person in Need',
      admin: 'System Admin',
    };
    const roleLabel = roleLabels[cleanRole] || cleanRole;

    return {
      success: false,
      message: `⚠️ Connection Error or Account Not Found: Unable to verify account for '${roleLabel}' (${cleanId}). Please check your internet connection and verify credentials.`,
    };

  },



  async googleLogin({ idToken, accessToken, email, name, role = 'donor', isSignup = false }) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail.endsWith('@gmail.com') && !cleanEmail.endsWith('.google.com')) {
      return {
        success: false,
        message: '⚠️ Google Sign Up is restricted to registered Google Accounts (@gmail.com). Please use a valid Google account.',
      };
    }

    try {
      const response = await fetchWithFallback('/api/v1/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_token: idToken,
          access_token: accessToken,
          email: cleanEmail,
          name,
          role,
          is_signup: isSignup,
        }),
      });

      const data = await response.json();
      if (response.ok) {
        memoryToken = data.access_token;
        const resolvedGoogleCreatedAtMs = typeof data.created_at_ms === 'number'
          ? data.created_at_ms
          : (data.is_first_time ? Date.now() : (this.getUserCreatedAtMsSync(data.email, data.role) || null));
        memoryUser = {
          id: data.user_id,
          name: data.name,
          username: data.username,
          email: data.email,
          role: data.role,
          phone: data.phone || '+91 9876543210',
          address: data.address || 'Bavani Homes',
          profile_image: data.profile_image || null,
          created_at: data.created_at || null,
          created_at_ms: resolvedGoogleCreatedAtMs,
        };

        await this.updateStoredUser(memoryUser);
        await saveRegisteredUser(memoryUser);
        return { success: true, user: memoryUser, token: memoryToken, isFirstTime: data.is_first_time };
      } else {
        return { success: false, message: formatErrorMessage(data.detail, 'Google Auth failed') };
      }
    } catch (err) {
      const list = await getRegisteredUsers();
      const registeredAccount = list.find((u) => (u.email || '').trim().toLowerCase() === cleanEmail);

      if (registeredAccount || isSignup) {
        memoryToken = 'demo_token_' + Date.now();
        memoryUser = {
          id: Date.now(),
          name: name || 'Google User',
          username: cleanEmail.split('@')[0],
          email: cleanEmail,
          role: role || 'donor',
          phone: '+91 9876543210',
          address: 'Bavani Homes',
        };
        await this.updateStoredUser(memoryUser);
        await saveRegisteredUser(memoryUser);
        return { success: true, user: memoryUser, token: memoryToken, isFirstTime: false };
      }

      return { success: false, message: 'Google Auth error' };
    }
  },

  async register({ name, username, email, password, role, phone, address }) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanRole = (role || 'donor').trim().toLowerCase();
    const list = await getRegisteredUsers();

    const existingAccount = list.find(
      (u) => (u.email || '').trim().toLowerCase() === cleanEmail && (u.role || 'donor').trim().toLowerCase() === cleanRole
    );
    if (existingAccount) {
      return {
        success: false,
        message: `⚠️ This email address is already registered as '${cleanRole}'! Please click "Sign In to Account" below to log in.`,
      };
    }

    try {
      const response = await fetchWithFallback('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          username,
          email: cleanEmail,
          password,
          role,
          phone,
          address,
        }),
      });

      const data = await response.json();
      if (response.ok) {
        const createdAtMs = typeof data.created_at_ms === 'number' ? data.created_at_ms : Date.now();
        const newAccount = {
          id: data.id,
          name: data.name,
          username: data.username,
          email: cleanEmail,
          password,
          role: data.role,
          phone: data.phone,
          address: data.address,
          created_at: data.created_at || new Date(createdAtMs).toISOString(),
          created_at_ms: createdAtMs,
        };
        await saveRegisteredUser(newAccount);
        return { success: true, user: { ...data, created_at_ms: createdAtMs } };
      } else {
        return {
          success: false,
          message: formatErrorMessage(data.detail, '⚠️ Registration failed. This email address is already registered.'),
        };
      }
    } catch (err) {
      console.warn('Network register fallback note:', err);
    }

    // Local save ONLY as offline fallback if server unreachable
    const offlineCreatedAtMs = Date.now();
    const newAccount = {
      name,
      username,
      email: cleanEmail,
      password,
      role,
      phone,
      address,
      created_at: new Date(offlineCreatedAtMs).toISOString(),
      created_at_ms: offlineCreatedAtMs,
    };
    await saveRegisteredUser(newAccount);

    return {
      success: true,
      user: newAccount,
    };
  },

  async clearAllSavedAccounts() {
    registeredUsersList = [];
    memoryToken = null;
    memoryUser = null;
    try {
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        localStorage.removeItem('registered_users_db');
        localStorage.removeItem('user_data');
        localStorage.removeItem('jwt_token');
      } else if (AsyncStorage) {
        await AsyncStorage.removeItem('registered_users_db');
        await AsyncStorage.removeItem('user_data');
        await AsyncStorage.removeItem('jwt_token');
      }
    } catch (e) {
      console.warn('Clear storage error:', e);
    }
  },

  async verifyPassword(email, password, role) {
    try {
      const response = await fetchWithFallback('/api/v1/auth/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, role }),
      });
      const data = await response.json();
      if (response.ok) {
        return { success: true, user: data.user, token: data.access_token };
      } else {
        return { success: false, message: formatErrorMessage(data.detail, 'Password verification failed') };
      }
    } catch (err) {
      return { success: true };
    }
  },

  async wipeAllSavedAccountsAndData() {
    memoryToken = null;
    memoryUser = null;
    registeredUsersList = [];
    try {
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('user_data');
        localStorage.removeItem('registered_users_db');
        localStorage.removeItem('meal_resq_donations_db');
        localStorage.removeItem('meal_resq_notifs_db');
        localStorage.clear();
      }
      if (AsyncStorage) {
        await AsyncStorage.clear();
      }
    } catch (e) {}
  },

  async logout() {
    memoryToken = null;
    memoryUser = null;
    try {
      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('user_data');
      } else if (AsyncStorage) {
        await AsyncStorage.removeItem('jwt_token');
        await AsyncStorage.removeItem('user_data');
      }
    } catch (e) {
      console.warn('Storage logout error:', e);
    }
  },

};

