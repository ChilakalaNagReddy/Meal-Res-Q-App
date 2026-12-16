import { Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppConstants } from '../utils/constants';
import { authService, fetchWithFallback, ensureCleanLocalStorageReset } from './authService';


async function authHeaders(overrideEmail = null, overrideRole = null) {
  const token = await authService.getToken();
  const currentUser = await authService.getCurrentUser();
  let email = overrideEmail || currentUser?.email || '';
  let role = overrideRole || currentUser?.role || '';
  if ((!email || !role) && authService && typeof authService.getStoredUserSync === 'function') {
    const syncUser = authService.getStoredUserSync();
    if (!email && syncUser?.email) email = syncUser.email;
    if (!role && syncUser?.role) role = syncUser.role;
  }
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanRole = (role || '').trim().toLowerCase();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(cleanEmail ? { 'X-User-Email': cleanEmail } : {}),
    ...(cleanRole ? { 'X-User-Role': cleanRole } : {}),
  };
}


export function parseBackendDate(dateStr) {
  if (!dateStr) return new Date();
  if (dateStr instanceof Date) return dateStr;
  if (typeof dateStr === 'number') return new Date(dateStr);

  let s = String(dateStr).trim();
  s = s.replace(/^🕒\s*/, '').replace(/^Posted at\s*/i, '').replace(/^Posted Today at\s*/i, '').replace(/^Posted Yesterday at\s*/i, '').trim();

  if (s.toLowerCase() === 'today' || s.toLowerCase().startsWith('today')) return new Date();
  if (s.toLowerCase() === 'yesterday' || s.toLowerCase().startsWith('yesterday')) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d;
  }

  let isoFormat = s;
  if (s.includes(' ') && !s.includes('T')) {
    isoFormat = s.replace(' ', 'T');
  }

  let d = new Date(isoFormat);
  if (!isNaN(d.getTime())) return d;

  d = new Date(s);
  if (!isNaN(d.getTime())) return d;

  const cleanS = s.replace(/\bat\b/gi, '').trim();
  d = new Date(cleanS);
  if (!isNaN(d.getTime())) return d;

  return new Date();
}


export function formatExactDateAndTime(dateObj) {
  const d = parseBackendDate(dateObj);
  const now = new Date();
  const todayStr = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayStr = yesterday.toDateString();

  const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const dStr = d.toDateString();

  if (dStr === todayStr) {
    return `🕒 Today at ${timeStr}`;
  } else if (dStr === yesterdayStr) {
    return `🕒 Yesterday at ${timeStr}`;
  } else {
    const dateFormatted = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    return `🕒 ${dateFormatted} at ${timeStr}`;
  }
}

export function isDonationOlderThan24Hours(item) {
  if (!item) return false;
  let postedTime = item.posted_timestamp;
  if (!postedTime && item.created_at_raw) {
    postedTime = parseBackendDate(item.created_at_raw).getTime();
  }
  if (!postedTime && item.created_at) {
    postedTime = parseBackendDate(item.created_at).getTime();
  }
  if (!postedTime || isNaN(postedTime)) return false;
  const ageInMs = Date.now() - postedTime;
  return ageInMs >= 24 * 60 * 60 * 1000;
}

const formatCurrentTime = () => {
  try {
    return new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch (e) {
    return '11:40 AM';
  }
};



let localDonationsStore = [];
let deletedDonationIdsSet = new Set();

let localNotificationsStore = [];
let deletedNotificationIdsSet = new Set();

let localChatStore = {};
let localCommunityChatStore = [];
let lastSeenCommunityTs = 0;
let lastSeenCommunityByUser = {};
let chatLoadedFromAsyncStorage = false;
let donationsLoadedFromAsyncStorage = false;
let notifsLoadedFromAsyncStorage = false;
let backendDonationsSynced = false;
let backendNotifsSynced = false;
let backendChatsSynced = false;
let lastSyncedChatSig = '';
let lastSyncedDonationsSig = '';

let donationChangeListeners = new Set();

function saveChatToStorage() {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem('meal_resq_chats_db', JSON.stringify(localChatStore));
      localStorage.setItem('meal_resq_community_chats_db', JSON.stringify(localCommunityChatStore));
      localStorage.setItem('meal_resq_comm_last_seen_ts', String(lastSeenCommunityTs || 0));
      localStorage.setItem('meal_resq_comm_last_seen_map', JSON.stringify(lastSeenCommunityByUser || {}));
    }
    if (AsyncStorage) {
      AsyncStorage.setItem('meal_resq_chats_db', JSON.stringify(localChatStore)).catch(() => {});
      AsyncStorage.setItem('meal_resq_community_chats_db', JSON.stringify(localCommunityChatStore)).catch(() => {});
      AsyncStorage.setItem('meal_resq_comm_last_seen_ts', String(lastSeenCommunityTs || 0)).catch(() => {});
      AsyncStorage.setItem('meal_resq_comm_last_seen_map', JSON.stringify(lastSeenCommunityByUser || {})).catch(() => {});
    }
  } catch (e) {}
}

function loadChatFromStorage() {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('meal_resq_chats_db');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') localChatStore = parsed;
      }
      const rawComm = localStorage.getItem('meal_resq_community_chats_db');
      if (rawComm) {
        const parsedComm = JSON.parse(rawComm);
        if (Array.isArray(parsedComm)) localCommunityChatStore = parsedComm;
      }
      const rawSeen = localStorage.getItem('meal_resq_comm_last_seen_ts');
      if (rawSeen) {
        const n = Number(rawSeen);
        if (!isNaN(n) && n > lastSeenCommunityTs) lastSeenCommunityTs = n;
      }
      const rawSeenMap = localStorage.getItem('meal_resq_comm_last_seen_map');
      if (rawSeenMap) {
        const parsedMap = JSON.parse(rawSeenMap);
        if (parsedMap && typeof parsedMap === 'object') lastSeenCommunityByUser = parsedMap;
      }
    } else if (AsyncStorage && !chatLoadedFromAsyncStorage && !backendChatsSynced) {
      chatLoadedFromAsyncStorage = true;
      ensureCleanLocalStorageReset().then(() => {
        if (backendChatsSynced) return;
        AsyncStorage.getItem('meal_resq_comm_last_seen_ts').then(rawSeen => {
          const n = Number(rawSeen);
          if (!isNaN(n) && n > lastSeenCommunityTs) lastSeenCommunityTs = n;
        }).catch(() => {});
        AsyncStorage.getItem('meal_resq_comm_last_seen_map').then(rawSeenMap => {
          if (rawSeenMap) {
            const parsedMap = JSON.parse(rawSeenMap);
            if (parsedMap && typeof parsedMap === 'object') {
              lastSeenCommunityByUser = { ...parsedMap, ...lastSeenCommunityByUser };
            }
          }
        }).catch(() => {});
        AsyncStorage.getItem('meal_resq_chats_db').then(raw => {
          if (raw && !backendChatsSynced) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && Object.keys(localChatStore).length === 0) {
              localChatStore = parsed;
              notifyDonationChange();
            }
          }
        }).catch(() => {});
        AsyncStorage.getItem('meal_resq_community_chats_db').then(rawComm => {
          if (rawComm && !backendChatsSynced) {
            const parsedComm = JSON.parse(rawComm);
            if (Array.isArray(parsedComm) && localCommunityChatStore.length === 0) {
              localCommunityChatStore = parsedComm;
              notifyDonationChange();
            }
          }
        }).catch(() => {});
      }).catch(() => {});
    }
  } catch (e) {}
}


function notifyDonationChange() {
  saveDonationsToStorage();
  saveNotificationsToStorage();
  saveChatToStorage();
  donationChangeListeners.forEach(cb => {
    try { cb(); } catch (e) {}
  });
}


export function isExpiredDonation(item) {
  if (!item) return true;
  try {
    const dateObj = parseBackendDate(item.created_at_raw || item.created_at || item.posted_timestamp);
    const timeMs = dateObj.getTime();
    if (isNaN(timeMs) || timeMs <= 0) return false;
    const ageMs = Date.now() - timeMs;
    return ageMs > 24 * 60 * 60 * 1000; // 24 Hours cutoff
  } catch (e) {
    return false;
  }
}

export function deduplicateDonationsStore(list) {
  if (!Array.isArray(list)) return [];

  const seenIds = new Set();
  const seenContentKeys = new Set();

  return list.filter(item => {
    if (!item) return false;
    if (isExpiredDonation(item)) return false;
    const idStr = String(item.id || '');
    if (deletedDonationIdsSet.has(idStr)) return false;

    if (seenIds.has(idStr)) return false;

    const fName = (item.food_name || '').trim().toLowerCase();
    const fQty = (item.quantity || '').trim().toLowerCase();
    const fAddr = (item.pickup_address || '').trim().toLowerCase();
    const contentKey = `${fName}_${fQty}_${fAddr}`;

    if (isPendingLocalDonation(item) && contentKey.length > 3) {
      if (seenContentKeys.has(contentKey)) return false;
      seenContentKeys.add(contentKey);
    } else if (contentKey.length > 3) {
      seenContentKeys.add(contentKey);
    }

    seenIds.add(idStr);
    return true;
  });
}

function isPendingLocalDonation(d) {
  return Boolean(d && (String(d.id).startsWith('temp_') || d.is_optimistic));
}

function saveDonationsToStorage() {
  try {
    localDonationsStore = deduplicateDonationsStore(localDonationsStore);
    const itemsToPersist = localDonationsStore.filter(
      d => d && (typeof d.id === 'number' || isPendingLocalDonation(d)) && !isDonationOlderThan24Hours(d)
    );
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem('meal_resq_donations_db', JSON.stringify(itemsToPersist));
      localStorage.setItem('meal_resq_deleted_donations_db', JSON.stringify(Array.from(deletedDonationIdsSet)));
    }
    if (AsyncStorage) {
      AsyncStorage.setItem('meal_resq_donations_db', JSON.stringify(itemsToPersist)).catch(() => {});
      AsyncStorage.setItem('meal_resq_deleted_donations_db', JSON.stringify(Array.from(deletedDonationIdsSet))).catch(() => {});
    }
  } catch (e) {}
}


function loadDonationsFromStorage() {
  try {
    let raw = null;
    let deletedRaw = null;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      raw = localStorage.getItem('meal_resq_donations_db');
      deletedRaw = localStorage.getItem('meal_resq_deleted_donations_db');
    }
    if (deletedRaw) {
      const deletedArr = JSON.parse(deletedRaw);
      if (Array.isArray(deletedArr)) {
        deletedDonationIdsSet = new Set(deletedArr.map(id => String(id)));
      }
    }
    const pendingInMemory = localDonationsStore.filter(
      d => isPendingLocalDonation(d) && !deletedDonationIdsSet.has(String(d.id))
    );
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const merged = [...parsed, ...pendingInMemory].filter(
          d => d && !deletedDonationIdsSet.has(String(d.id))
        );
        localDonationsStore = deduplicateDonationsStore(merged);
      }
    } else if (pendingInMemory.length > 0) {
      localDonationsStore = deduplicateDonationsStore(pendingInMemory);
    }


    if (Platform.OS !== 'web' && AsyncStorage && !donationsLoadedFromAsyncStorage && !backendDonationsSynced) {
      donationsLoadedFromAsyncStorage = true;
      ensureCleanLocalStorageReset().then(() => {
        if (backendDonationsSynced) return;
        AsyncStorage.getItem('meal_resq_deleted_donations_db').then(del => {
          if (del && !backendDonationsSynced) {
            const arr = JSON.parse(del);
            if (Array.isArray(arr)) deletedDonationIdsSet = new Set(arr.map(id => String(id)));
          }
        }).catch(() => {});
        AsyncStorage.getItem('meal_resq_donations_db').then(res => {
          if (res && !backendDonationsSynced) {
            const arr = JSON.parse(res);
            if (Array.isArray(arr)) {
              const memPending = localDonationsStore.filter(
                d => isPendingLocalDonation(d) && !deletedDonationIdsSet.has(String(d.id))
              );
              localDonationsStore = deduplicateDonationsStore([...arr, ...memPending]);
            }
          }
        }).catch(() => {});
      }).catch(() => {});
    }
  } catch (e) {}
}

function saveNotificationsToStorage() {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem('meal_resq_notifs_db', JSON.stringify(localNotificationsStore));
      localStorage.setItem('meal_resq_deleted_notifs_db', JSON.stringify(Array.from(deletedNotificationIdsSet)));
    }
    if (AsyncStorage) {
      AsyncStorage.setItem('meal_resq_notifs_db', JSON.stringify(localNotificationsStore)).catch(() => {});
      AsyncStorage.setItem('meal_resq_deleted_notifs_db', JSON.stringify(Array.from(deletedNotificationIdsSet))).catch(() => {});
    }
  } catch (e) {}
}

function loadNotificationsFromStorage() {
  try {
    let raw = null;
    let deletedRaw = null;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      raw = localStorage.getItem('meal_resq_notifs_db');
      deletedRaw = localStorage.getItem('meal_resq_deleted_notifs_db');
    }
    if (deletedRaw) {
      const deletedArr = JSON.parse(deletedRaw);
      if (Array.isArray(deletedArr)) {
        deletedNotificationIdsSet = new Set(deletedArr.map(id => String(id)));
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localNotificationsStore = parsed.filter(n => !deletedNotificationIdsSet.has(String(n.id)));
      }
    }

    if (Platform.OS !== 'web' && AsyncStorage && !notifsLoadedFromAsyncStorage && !backendNotifsSynced) {
      notifsLoadedFromAsyncStorage = true;
      ensureCleanLocalStorageReset().then(() => {
        if (backendNotifsSynced) return;
        AsyncStorage.getItem('meal_resq_deleted_notifs_db').then(del => {
          if (del && !backendNotifsSynced) {
            const arr = JSON.parse(del);
            if (Array.isArray(arr)) deletedNotificationIdsSet = new Set(arr.map(id => String(id)));
          }
        }).catch(() => {});
        AsyncStorage.getItem('meal_resq_notifs_db').then(res => {
          if (res && !backendNotifsSynced) {
            const arr = JSON.parse(res);
            if (Array.isArray(arr)) {
              localNotificationsStore = arr.filter(n => !deletedNotificationIdsSet.has(String(n.id)));
            }
          }
        }).catch(() => {});
      }).catch(() => {});
    }
  } catch (e) {}
}

// Initial load & Cross-Tab Broadcast listener (Web only)
loadDonationsFromStorage();
loadNotificationsFromStorage();

if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', () => {
    loadDonationsFromStorage();
    loadNotificationsFromStorage();
    loadChatFromStorage();
  });
}







export const apiService = {
  inferPartnerRole(roleOrLabel) {
    const raw = String(roleOrLabel || '').trim().toLowerCase();
    if (!raw || raw === 'donor' || raw === 'user') return 'ngo';
    if (raw.includes('ngo')) return 'ngo';
    if (raw.includes('volunteer')) return 'volunteer';
    if (raw.includes('needer') || raw.includes('community') || raw.includes('recipient')) return 'needer';
    return raw;
  },

  getChatThreadKey(donationId, partnerRole = null, partnerEmail = null, partnerName = null) {
    const baseId = String(donationId || 'default');
    if (!partnerRole) return baseId;
    const role = this.inferPartnerRole(partnerRole);
    const cleanEmail = String(partnerEmail || '').trim().toLowerCase();
    if (cleanEmail) {
      return `${baseId}__${role}__${cleanEmail}`;
    }

    const cleanName = String(partnerName || '').trim().toLowerCase();
    if (cleanName) {
      loadChatFromStorage();
      const prefix = `${baseId}__${role}__`;
      const matchedKey = Object.keys(localChatStore).find(k => {
        if (!k.startsWith(prefix)) return false;
        const msgs = localChatStore[k];
        return Array.isArray(msgs) && msgs.some(m =>
          (m.partnerName && m.partnerName.trim().toLowerCase() === cleanName) ||
          (m.senderName && m.senderName.trim().toLowerCase() === cleanName)
        );
      });
      if (matchedKey) return matchedKey;
      return `${baseId}__${role}__name_${cleanName.replace(/[^a-z0-9]+/g, '_')}`;
    }

    return `${baseId}__${role}`;
  },

  getUserProfileImage(email = null, role = null, name = null, fallbackImage = null) {
    const synced = authService && typeof authService.getUserProfileImageSync === 'function'
      ? authService.getUserProfileImageSync(email, role, name)
      : null;
    if (synced && typeof synced === 'string' && synced.trim().length > 0) {
      return synced;
    }
    if (fallbackImage && typeof fallbackImage === 'string' && fallbackImage.trim().length > 0) {
      return fallbackImage;
    }
    return null;
  },

  getChattedRolesForDonation(donationId) {
    loadChatFromStorage();
    const prefix = `${String(donationId || 'default')}__`;
    const roleLabels = {
      ngo: 'NGO',
      volunteer: 'Volunteer',
      needer: 'Needer',
    };
    const threads = [];

    Object.keys(localChatStore).forEach(key => {
      if (!key.startsWith(prefix)) return;
      const msgs = localChatStore[key];
      if (!Array.isArray(msgs) || msgs.length === 0) return;

      const rest = key.slice(prefix.length);
      const parts = rest.split('__');
      const role = parts[0] || '';
      if (!role || role === 'donor') return;

      const partnerMsgs = msgs.filter(m => m && m.senderRole && m.senderRole !== 'donor');
      const lastPartnerMsg = partnerMsgs[partnerMsgs.length - 1];
      const lastMsg = msgs[msgs.length - 1];
      const accountKeyPart = parts.slice(1).join('__');
      const partnerEmail = lastPartnerMsg?.senderEmail || lastMsg?.partnerEmail || (accountKeyPart.includes('@') ? accountKeyPart : '');
      const senderName = lastPartnerMsg?.senderName || lastMsg?.partnerName || partnerEmail || roleLabels[role] || role.toUpperCase();

      threads.push({
        threadKey: key,
        role,
        roleLabel: roleLabels[role] || role.toUpperCase(),
        partnerEmail,
        senderName,
        senderProfileImage: this.getUserProfileImage(partnerEmail, role, senderName, lastPartnerMsg?.senderProfileImage),
        lastMessage: lastMsg?.text || '',
        lastTime: lastMsg?.time || '',
        lastTimestamp: lastMsg?.timestamp || lastMsg?.id || 0,
        hasUnreadForDonor: msgs.some(m => m && m.unreadForDonor),
        messageCount: msgs.length,
      });
    });

    threads.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));
    return threads;
  },

  getChatMessages(donationId, partnerRole = null, partnerEmail = null, partnerName = null, threadKey = null) {
    loadChatFromStorage();
    const key = threadKey || this.getChatThreadKey(donationId, partnerRole, partnerEmail, partnerName);
    if (!localChatStore[key] || !Array.isArray(localChatStore[key])) {
      localChatStore[key] = [];
    }
    return localChatStore[key];
  },

  sendChatMessage(donationId, senderRole, senderName, textMsg, isVoice = false, partnerRole = null, partnerEmail = null, partnerName = null, senderEmail = null, threadKey = null, senderProfileImage = null) {
    loadChatFromStorage();
    const effectivePartnerRole = partnerRole || (senderRole && senderRole !== 'donor' ? senderRole : 'ngo');
    const cleanSenderEmail = String(senderEmail || '').trim().toLowerCase();
    const effectivePartnerEmail = String(partnerEmail || (senderRole !== 'donor' ? cleanSenderEmail : '') || '').trim().toLowerCase();
    const effectivePartnerName = partnerName || (senderRole !== 'donor' ? senderName : '') || '';
    const key = threadKey || this.getChatThreadKey(donationId, effectivePartnerRole, effectivePartnerEmail, effectivePartnerName);
    if (!localChatStore[key] || !Array.isArray(localChatStore[key])) {
      localChatStore[key] = [];
    }
    const resolvedAvatar = this.getUserProfileImage(cleanSenderEmail, senderRole, senderName, senderProfileImage) || '';
    const timeStr = formatCurrentTime();
    const nowTs = Date.now();
    const clientMsgId = `dmsg_${nowTs}_${Math.floor(Math.random() * 100000)}`;
    const newMsg = {
      id: clientMsgId,
      client_msg_id: clientMsgId,
      timestamp: nowTs,
      senderRole: senderRole || 'user',
      senderName: senderName || 'User',
      senderEmail: cleanSenderEmail,
      senderProfileImage: resolvedAvatar,
      partnerRole: this.inferPartnerRole(effectivePartnerRole),
      partnerEmail: effectivePartnerEmail,
      partnerName: effectivePartnerName,
      text: textMsg,
      time: timeStr,
      isVoice: !!isVoice,
      unreadForDonor: senderRole !== 'donor',
      unreadForClaimer: senderRole === 'donor',
    };
    localChatStore[key].push(newMsg);
    saveChatToStorage();
    notifyDonationChange();

    fetchWithFallback('/api/v1/chat/donation-messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_msg_id: clientMsgId,
        donation_id: String(donationId || 'default'),
        thread_key: key,
        sender_role: newMsg.senderRole,
        sender_name: newMsg.senderName,
        sender_email: newMsg.senderEmail,
        sender_profile_image: resolvedAvatar,
        partner_role: newMsg.partnerRole,
        partner_email: newMsg.partnerEmail,
        partner_name: newMsg.partnerName,
        text: newMsg.text,
        time_str: newMsg.time,
        timestamp_ms: newMsg.timestamp,
        is_voice: newMsg.isVoice,
        unread_for_donor: newMsg.unreadForDonor,
        unread_for_claimer: newMsg.unreadForClaimer,
      }),
    }).catch(() => {});

    return localChatStore[key];
  },

  markChatAsRead(donationId, userRole, partnerRole = null, partnerEmail = null, partnerName = null, threadKey = null) {
    loadChatFromStorage();
    const effectivePartnerRole = partnerRole || (userRole && userRole !== 'donor' ? userRole : 'ngo');
    const key = threadKey || this.getChatThreadKey(donationId, effectivePartnerRole, partnerEmail, partnerName);
    const msgs = localChatStore[key];
    let changed = false;
    if (Array.isArray(msgs)) {
      const now = Date.now();
      msgs.forEach(m => {
        const isMySentMsg = (userRole === 'donor' && m.senderRole === 'donor') || (userRole !== 'donor' && m.senderRole !== 'donor');
        if (!isMySentMsg && (!m.seenByReceiver || !m.seenAtTimestamp)) {
          m.seenByReceiver = true;
          if (!m.seenAtTimestamp) m.seenAtTimestamp = now;
          changed = true;
        }
        if (userRole === 'donor' && m.unreadForDonor) {
          m.unreadForDonor = false;
          changed = true;
        } else if (userRole !== 'donor' && m.unreadForClaimer) {
          m.unreadForClaimer = false;
          changed = true;
        }
      });
      if (changed) {
        saveChatToStorage();
        notifyDonationChange();
        fetchWithFallback('/api/v1/chat/donation-messages/mark-read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thread_key: key, user_role: userRole || 'user' }),
        }).catch(() => {});
      }
    }
  },


  hasUnreadChat(donationId, userRole, partnerRole = null, partnerEmail = null, partnerName = null, threadKey = null) {
    loadChatFromStorage();
    if (userRole === 'donor' && !partnerRole && !threadKey) {
      return this.getChattedRolesForDonation(donationId).some(t => t.hasUnreadForDonor);
    }
    const effectivePartnerRole = partnerRole || (userRole && userRole !== 'donor' ? userRole : 'ngo');
    const key = threadKey || this.getChatThreadKey(donationId, effectivePartnerRole, partnerEmail, partnerName);
    const msgs = localChatStore[key];
    if (!Array.isArray(msgs)) return false;
    return msgs.some(m => userRole === 'donor' ? m.unreadForDonor : m.unreadForClaimer);
  },

  getUnreadDonationChatSummary(user) {
    loadChatFromStorage();
    if (!user) return { count: 0, latest: null };
    const role = (user.role || '').trim().toLowerCase();
    const uEmail = (user.email || '').trim().toLowerCase();
    const uName = (user.name || '').trim().toLowerCase();
    let count = 0;
    let latest = null;

    if (role === 'donor') {
      const myDonations = this.getLocalDonationsSync(user);
      const myIds = new Set(myDonations.map(d => String(d.id)));
      const foodById = {};
      myDonations.forEach(d => { foodById[String(d.id)] = d.food_name; });

      Object.keys(localChatStore).forEach(key => {
        const idx = key.indexOf('__');
        const donId = idx !== -1 ? key.slice(0, idx) : key;
        if (!myIds.has(String(donId))) return;
        const msgs = localChatStore[key];
        if (!Array.isArray(msgs)) return;
        msgs.forEach(m => {
          if (m && !m.isVoice && m.unreadForDonor) {
            count += 1;
            const ts = m.timestamp || 0;
            if (!latest || ts >= (latest.timestamp || 0)) {
              latest = { ...m, donation_id: donId, food_name: foodById[String(donId)] || 'Posted Food', thread_key: key };
            }
          }
        });
      });
    } else if (role === 'ngo' || role === 'volunteer' || role === 'needer') {
      const foodById = {};
      (localDonationsStore || []).forEach(d => { if (d) foodById[String(d.id)] = d.food_name; });

      Object.keys(localChatStore).forEach(key => {
        const parts = key.split('__');
        if (parts.length < 2) return;
        const donId = parts[0];
        const keyRole = parts[1];
        if (keyRole !== role) return;
        const accountPart = parts.slice(2).join('__');
        const expectedNamePart = uName ? `name_${uName.replace(/[^a-z0-9]+/g, '_')}` : '';
        const matchesUser =
          (uEmail && accountPart === uEmail) ||
          (expectedNamePart && accountPart === expectedNamePart);
        if (!matchesUser) return;

        const msgs = localChatStore[key];
        if (!Array.isArray(msgs)) return;
        msgs.forEach(m => {
          if (m && !m.isVoice && m.unreadForClaimer) {
            count += 1;
            const ts = m.timestamp || 0;
            if (!latest || ts >= (latest.timestamp || 0)) {
              latest = { ...m, donation_id: donId, food_name: foodById[String(donId)] || 'Posted Food', thread_key: key };
            }
          }
        });
      });
    }

    return { count, latest };
  },

  _getCommunityUserKey(user = null) {
    const active = user || (authService && typeof authService.getStoredUserSync === 'function' ? authService.getStoredUserSync() : null);
    const email = String(active?.email || '').trim().toLowerCase();
    const role = String(active?.role || '').trim().toLowerCase();
    return email ? `${email}|${role}` : '';
  },

  _getCommunityCutoffMs(user = null) {
    const active = user || (authService && typeof authService.getStoredUserSync === 'function' ? authService.getStoredUserSync() : null);
    if (!active) return 0;
    if (typeof active.created_at_ms === 'number' && !isNaN(active.created_at_ms) && active.created_at_ms > 0) {
      return active.created_at_ms;
    }
    if (authService && typeof authService.getUserCreatedAtMsSync === 'function') {
      return authService.getUserCreatedAtMsSync(active.email, active.role) || 0;
    }
    return 0;
  },

  _isCommunityMsgFromUser(m, user = null) {
    if (!m || !user) return false;
    const uEmail = String(user.email || '').trim().toLowerCase();
    const uRole = String(user.role || '').trim().toLowerCase();
    const uName = String(user.name || '').trim().toLowerCase();
    const sEmail = String(m.senderEmail || '').trim().toLowerCase();
    const sRole = String(m.senderRole || '').trim().toLowerCase();
    const sName = String(m.senderName || '').trim().toLowerCase();
    if (uEmail && sEmail) return sEmail === uEmail && (!uRole || !sRole || sRole === uRole);
    return !!(uName && sName === uName && (!uRole || !sRole || sRole === uRole));
  },

  _getUserLastSeenCommunityTs(user = null) {
    const key = this._getCommunityUserKey(user);
    if (key && typeof lastSeenCommunityByUser[key] === 'number') {
      return lastSeenCommunityByUser[key];
    }
    return key ? 0 : lastSeenCommunityTs;
  },

  markCommunityChatAsRead(user = null) {
    loadChatFromStorage();
    const visibleMsgs = this.getCommunityChatMessages(user);
    const maxTs = (visibleMsgs || []).reduce((max, m) => {
      const t = m?.timestamp || 0;
      return t > max ? t : max;
    }, 0);
    const nextTs = Math.max(Date.now(), maxTs);
    const key = this._getCommunityUserKey(user);
    if (key) {
      const prevTs = typeof lastSeenCommunityByUser[key] === 'number' ? lastSeenCommunityByUser[key] : 0;
      if (nextTs > prevTs) {
        lastSeenCommunityByUser[key] = nextTs;
        saveChatToStorage();
        notifyDonationChange();
      }
    } else if (nextTs > lastSeenCommunityTs) {
      lastSeenCommunityTs = nextTs;
      saveChatToStorage();
      notifyDonationChange();
    }
  },

  getUnreadCommunityChatSummary(user = null) {
    loadChatFromStorage();
    const active = user || (authService && typeof authService.getStoredUserSync === 'function' ? authService.getStoredUserSync() : null);
    const cutoffMs = this._getCommunityCutoffMs(active);
    const seenTs = this._getUserLastSeenCommunityTs(active);
    const unread = (localCommunityChatStore || []).filter(m => {
      if (!m || m.isVoice) return false;
      const ts = m.timestamp || 0;
      if (cutoffMs > 0 && ts < cutoffMs) return false;
      if (ts <= seenTs) return false;
      if (this._isCommunityMsgFromUser(m, active)) return false;
      return true;
    });
    return {
      count: unread.length,
      latest: unread.length > 0 ? unread[unread.length - 1] : null,
    };
  },

  getCommunityChatMessages(user = null) {
    loadChatFromStorage();
    const active = user || (authService && typeof authService.getStoredUserSync === 'function' ? authService.getStoredUserSync() : null);
    const cutoffMs = this._getCommunityCutoffMs(active);
    if (!cutoffMs) return localCommunityChatStore;
    return (localCommunityChatStore || []).filter(m => {
      if (!m) return false;
      if (this._isCommunityMsgFromUser(m, active)) return true;
      return (m.timestamp || 0) >= cutoffMs;
    });
  },

  sendCommunityChatMessage(userObj, textMsg, isVoice = false) {
    loadChatFromStorage();
    const timeStr = formatCurrentTime();
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    const clientMsgId = `cmsg_${now.getTime()}_${Math.floor(Math.random() * 100000)}`;
    const cleanEmail = String(userObj?.email || '').trim().toLowerCase();
    const resolvedAvatar = this.getUserProfileImage(cleanEmail, userObj?.role, userObj?.name, userObj?.profile_image) || '';

    const newMsg = {
      id: clientMsgId,
      client_msg_id: clientMsgId,
      senderName: userObj?.name || 'Community Member',
      senderRole: userObj?.role || 'user',
      senderEmail: cleanEmail,
      senderProfileImage: resolvedAvatar,
      text: textMsg,
      time: timeStr,
      dateStr: dateStr,
      timestamp: now.getTime(),
      isVoice: !!isVoice,
    };


    localCommunityChatStore.push(newMsg);
    saveChatToStorage();
    notifyDonationChange();

    fetchWithFallback('/api/v1/chat/community-messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_msg_id: clientMsgId,
        sender_name: newMsg.senderName,
        sender_role: newMsg.senderRole,
        sender_email: newMsg.senderEmail,
        sender_profile_image: resolvedAvatar,
        text: newMsg.text,
        time_str: newMsg.time,
        date_str: newMsg.dateStr,
        timestamp_ms: newMsg.timestamp,
        is_voice: newMsg.isVoice,
      }),
    }).catch(() => {});

    return localCommunityChatStore;
  },

  deleteCommunityChatMessage(msgId) {
    loadChatFromStorage();
    const target = localCommunityChatStore.find(m => m.id === msgId || m.client_msg_id === msgId);
    const remoteId = target?.client_msg_id || msgId;
    localCommunityChatStore = localCommunityChatStore.filter(m => m.id !== msgId && m.client_msg_id !== msgId);
    saveChatToStorage();
    notifyDonationChange();
    fetchWithFallback(`/api/v1/chat/community-messages/${encodeURIComponent(String(remoteId))}`, { method: 'DELETE' }).catch(() => {});
    return localCommunityChatStore;
  },

  editCommunityChatMessage(msgId, newText) {
    loadChatFromStorage();
    const msg = localCommunityChatStore.find(m => m.id === msgId || m.client_msg_id === msgId);
    if (msg) {
      msg.text = newText;
      msg.edited = true;
      saveChatToStorage();
      notifyDonationChange();
      const remoteId = msg.client_msg_id || msg.id;
      fetchWithFallback(`/api/v1/chat/community-messages/${encodeURIComponent(String(remoteId))}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: newText }),
      }).catch(() => {});
    }
    return localCommunityChatStore;
  },

  deleteDonationChatMessage(donationId, msgId, partnerRole = null, partnerEmail = null, partnerName = null, threadKey = null) {
    loadChatFromStorage();
    const key = threadKey || this.getChatThreadKey(donationId, partnerRole, partnerEmail, partnerName);
    if (Array.isArray(localChatStore[key])) {
      const target = localChatStore[key].find(m => m.id === msgId || m.client_msg_id === msgId);
      const remoteId = target?.client_msg_id || msgId;
      localChatStore[key] = localChatStore[key].filter(m => m.id !== msgId && m.client_msg_id !== msgId);
      saveChatToStorage();
      notifyDonationChange();
      fetchWithFallback(`/api/v1/chat/donation-messages/${encodeURIComponent(String(remoteId))}`, { method: 'DELETE' }).catch(() => {});
    }
    return localChatStore[key] || [];
  },

  editDonationChatMessage(donationId, msgId, newText, partnerRole = null, partnerEmail = null, partnerName = null, threadKey = null) {
    loadChatFromStorage();
    const key = threadKey || this.getChatThreadKey(donationId, partnerRole, partnerEmail, partnerName);
    if (Array.isArray(localChatStore[key])) {
      const msg = localChatStore[key].find(m => m.id === msgId || m.client_msg_id === msgId);
      if (msg) {
        msg.text = newText;
        msg.edited = true;
        saveChatToStorage();
        notifyDonationChange();
        const remoteId = msg.client_msg_id || msg.id;
        fetchWithFallback(`/api/v1/chat/donation-messages/${encodeURIComponent(String(remoteId))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: newText }),
        }).catch(() => {});
      }
    }
    return localChatStore[key] || [];
  },

  async syncChatsFromBackend() {
    try {
      const token = await authService.getToken().catch(() => null);
      const cutoffMs = this._getCommunityCutoffMs();
      const commPath = cutoffMs > 0
        ? `/api/v1/chat/community-messages?since_ms=${encodeURIComponent(String(cutoffMs))}`
        : '/api/v1/chat/community-messages';
      const reqHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
      const [donRes, commRes] = await Promise.all([
        fetchWithFallback('/api/v1/chat/donation-messages').catch(() => null),
        fetchWithFallback(commPath, reqHeaders ? { headers: reqHeaders } : {}).catch(() => null),
      ]);

      let nextChatStore = localChatStore;
      let nextCommStore = localCommunityChatStore;

      if (donRes && donRes.ok) {
        backendChatsSynced = true;
        const rows = await donRes.json();
        if (Array.isArray(rows)) {
          const grouped = {};
          const remoteClientIds = new Set();
          rows.forEach(r => {
            if (!r || !r.thread_key) return;
            if (r.client_msg_id) remoteClientIds.add(String(r.client_msg_id));
            if (!grouped[r.thread_key]) grouped[r.thread_key] = [];
            grouped[r.thread_key].push(r);
          });
          const nowMs = Date.now();
          Object.keys(localChatStore || {}).forEach(tk => {
            const localList = localChatStore[tk];
            if (!Array.isArray(localList)) return;
            localList.forEach(m => {
              if (m && m.client_msg_id && !remoteClientIds.has(String(m.client_msg_id)) && (nowMs - (m.timestamp || 0) < 10000)) {
                if (!grouped[tk]) grouped[tk] = [];
                grouped[tk].push(m);
              }
            });
          });
          nextChatStore = grouped;
        }
      }

      if (commRes && commRes.ok) {
        const rows = await commRes.json();
        if (Array.isArray(rows)) {
          const remoteClientIds = new Set(rows.map(r => r?.client_msg_id).filter(Boolean).map(String));
          const nowMs = Date.now();
          const pendingLocal = (localCommunityChatStore || []).filter(
            m => m && m.client_msg_id && !remoteClientIds.has(String(m.client_msg_id)) && (nowMs - (m.timestamp || 0) < 10000)
          );
          nextCommStore = [...rows, ...pendingLocal];
        }
      }

      const nextSig = JSON.stringify({ d: nextChatStore, c: nextCommStore });
      if (nextSig !== lastSyncedChatSig) {
        lastSyncedChatSig = nextSig;
        localChatStore = nextChatStore;
        localCommunityChatStore = nextCommStore;
        saveChatToStorage();
        notifyDonationChange();
      }
    } catch (e) {}
  },



  subscribeToDonations(callback) {
    if (typeof callback === 'function') {
      donationChangeListeners.add(callback);
      return () => donationChangeListeners.delete(callback);
    }
    return () => {};
  },




  // Navigation & Location Mapping
  openMapLocation(address) {
    const encoded = encodeURIComponent(address || 'Local Community Center');
    const url = `https://www.google.com/maps/search/?api=1&query=${encoded}`;
    Linking.openURL(url).catch(() => {});
  },

  async createDonation(donationData) {
    const timeStr = formatCurrentTime();
    const foodTitle = donationData.food_name || donationData.food_title || donationData.title || 'Surplus Food';
    const foodQty = donationData.quantity || '5 kg';
    const foodCat = donationData.category || 'Vegetarian';
    const foodLoc = donationData.pickup_address || donationData.location || donationData.address || 'Local Community Center';
    const tempId = `temp_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    let imgStr = donationData.image_url || donationData.food_image || null;
    if (imgStr && typeof imgStr === 'string' && imgStr.length > 250000 && imgStr.startsWith('data:image')) {
      imgStr = null;
    }

    const newItem = {
      id: donationData.id || tempId,
      temp_id: tempId,
      is_optimistic: true,
      is_syncing: true,
      posted_timestamp: Date.now(),
      created_at: `🕒 Posted Today at ${timeStr}`,
      posted_at: `🕒 Posted at ${timeStr}`,
      time_ago: `🕒 Posted ${timeStr}`,
      food_name: foodTitle,
      quantity: foodQty,
      category: foodCat,
      expiry_time: donationData.expiry_time || 'Within 4 Hours',
      pickup_address: foodLoc,
      description: donationData.description || '',
      image_url: imgStr || donationData.image_url || donationData.food_image,
      food_image: imgStr || donationData.image_url || donationData.food_image,
      donor_id: donationData.donor_id || '',
      donor_name: donationData.donor_name || 'Food Donor',
      donor_phone: donationData.donor_phone || '+91 9876543210',
      donor_email: donationData.donor_email || '',
      posted_by_email: (donationData.donor_email || '').trim().toLowerCase(),
      status: 'available',
    };

    localDonationsStore = [newItem, ...localDonationsStore.filter(d => String(d.id) !== String(newItem.id))];

    localNotificationsStore = [
      {
        id: Date.now(),
        is_broadcast_to_receivers: true,
        title: `🍲 New Surplus Food Posted: ${newItem.food_name}`,
        message: `Fresh ${newItem.quantity} of ${newItem.category} posted at ${newItem.pickup_address}. Available now for NGO & community claim!`,
        created_at: `🕒 Posted Today at ${timeStr}`,
        posted_at: `🕒 Posted Today at ${timeStr}`,
      },
      ...localNotificationsStore,
    ];

    saveDonationsToStorage();
    notifyDonationChange();

    try {
      const headers = await authHeaders(donationData.donor_email);
      const payload = {
        food_name: foodTitle,
        quantity: foodQty,
        category: foodCat,
        expiry_time: donationData.expiry_time || 'Within 4 Hours',
        pickup_address: foodLoc,
        description: donationData.description || '',
        food_image: imgStr,
        donor_email: donationData.donor_email || newItem.donor_email || '',
      };

      const res = await fetchWithFallback('/api/v1/donor/donations', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (res && res.ok) {
        const saved = await res.json();
        if (saved && saved.id) {
          const dateObj = parseBackendDate(saved.created_at);
          const exactFormattedStr = formatExactDateAndTime(dateObj);
          const formattedSaved = {
            ...newItem,
            id: saved.id,
            donor_id: saved.donor_id || newItem.donor_id,
            donor_name: saved.donor_name || newItem.donor_name,
            donor_phone: saved.donor_phone || newItem.donor_phone,
            donor_email: saved.donor_email || newItem.donor_email,
            food_image: saved.food_image || newItem.food_image,
            image_url: saved.food_image || newItem.image_url,
            status: saved.status || newItem.status || 'available',
            is_optimistic: false,
            is_syncing: false,
            created_at: exactFormattedStr,
            posted_at: exactFormattedStr,
            created_at_raw: saved.created_at,
            posted_timestamp: dateObj.getTime(),
          };

          const remaining = localDonationsStore.filter(
            d => String(d.id) !== String(tempId) && String(d.id) !== String(newItem.id) && String(d.id) !== String(saved.id)
          );
          localDonationsStore = deduplicateDonationsStore([formattedSaved, ...remaining]);

          saveDonationsToStorage();
          notifyDonationChange();
          return formattedSaved;
        }
      }
    } catch (e) {
      console.warn('Create donation remote POST error:', e);
    } finally {
      newItem.is_syncing = false;
    }

    return newItem;
  },

  addOptimisticDonation(donationData) {
    return this.createDonation(donationData);
  },

  async updateDonation(id, donationData) {
    const idStr = String(id);
    const timeStr = formatCurrentTime();
    
    localDonationsStore = localDonationsStore.map(item => {
      if (String(item.id) === idStr) {
        return {
          ...item,
          food_name: donationData.food_name || item.food_name,
          quantity: donationData.quantity || item.quantity,
          category: donationData.category || item.category,
          expiry_time: donationData.expiry_time || item.expiry_time,
          pickup_address: donationData.pickup_address || item.pickup_address,
          description: donationData.description !== undefined ? donationData.description : item.description,
          image_url: donationData.image_url || donationData.food_image || item.image_url,
          food_image: donationData.image_url || donationData.food_image || item.food_image,
          updated_at: `🕒 Updated at ${timeStr}`,
        };
      }
      return item;
    });

    saveDonationsToStorage();
    notifyDonationChange();

    try {
      const headers = await authHeaders();
      const payload = {
        food_name: donationData.food_name,
        quantity: donationData.quantity,
        category: donationData.category,
        expiry_time: donationData.expiry_time,
        pickup_address: donationData.pickup_address,
        description: donationData.description,
        food_image: donationData.image_url || donationData.food_image || null,
      };
      const res = await fetchWithFallback(`/api/v1/donor/donations/${id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      });
      if (res && res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('updateDonation remote note:', e);
    }
    return { success: true };
  },

  getLocalDonationsSync(currentUser) {
    loadDonationsFromStorage();
    const list = deduplicateDonationsStore(localDonationsStore.filter(d => d && !deletedDonationIdsSet.has(String(d.id))));
    if (!currentUser || (currentUser.role || '').toLowerCase() !== 'donor') {
      return list;
    }
    const uId = currentUser.id ? String(currentUser.id) : '';
    const uEmail = (currentUser.email || '').trim().toLowerCase();
    const uName = (currentUser.name || '').trim().toLowerCase();
    return list.filter(d => {
      const idMatch = uId && d.donor_id && String(d.donor_id) === uId;
      const emailMatch = uEmail && (
        (d.donor_email && d.donor_email.trim().toLowerCase() === uEmail) ||
        (d.posted_by_email && d.posted_by_email.trim().toLowerCase() === uEmail)
      );
      const nameMatch = uName && d.donor_name && d.donor_name.trim().toLowerCase() === uName;
      return Boolean(idMatch || emailMatch || nameMatch);
    });
  },

  getAvailableDonationsSync() {
    loadDonationsFromStorage();
    return deduplicateDonationsStore(localDonationsStore.filter(d => d && d.status === 'available' && !deletedDonationIdsSet.has(String(d.id))));
  },

  async getAllDonations() {
    loadDonationsFromStorage();
    await this.syncAllDonationsFromBackend();
    return deduplicateDonationsStore(localDonationsStore.filter(d => d && !deletedDonationIdsSet.has(String(d.id))));
  },

  async getMyDonations(currentUser) {
    loadDonationsFromStorage();
    try {
      const headers = await authHeaders(currentUser?.email, currentUser?.role);
      const res = await fetchWithFallback('/api/v1/donor/donations', { headers });
      if (res && res.ok) {
        backendDonationsSynced = true;
        const data = await res.json();
        if (Array.isArray(data)) {
          const formattedRemote = data.map(d => {
            const dateObj = parseBackendDate(d.created_at);
            const exactFormattedStr = formatExactDateAndTime(dateObj);
            return {
              id: d.id,
              donor_id: d.donor_id,
              created_at: exactFormattedStr,
              posted_at: exactFormattedStr,
              created_at_raw: d.created_at,
              posted_timestamp: dateObj.getTime(),
              food_name: d.food_name,
              quantity: d.quantity,
              category: d.category,
              expiry_time: d.expiry_time,
              pickup_address: d.pickup_address,
              description: d.description,
              image_url: d.food_image,
              food_image: d.food_image,
              donor_name: d.donor_name || currentUser?.name || 'Food Donor',
              donor_phone: d.donor_phone || currentUser?.phone || '',
              donor_email: d.donor_email || currentUser?.email || '',
              claimed_by_name: d.claimed_by_name || null,
              claimed_by_phone: d.claimed_by_phone || null,
              claimed_by_role: d.claimed_by_role || null,
              claimed_by_email: d.claimed_by_email || null,
              status: d.status || 'available',
            };
          });

          const nowMs = Date.now();
          const remoteIds = new Set(formattedRemote.map(d => String(d.id)));
          const myRoleFilteredPending = this.getLocalDonationsSync(currentUser).filter(
            d => d && !remoteIds.has(String(d.id)) && isPendingLocalDonation(d) && (nowMs - (d.posted_timestamp || 0) < 15000)
          );
          const otherDonations = localDonationsStore.filter(d => {
            if (!d || remoteIds.has(String(d.id)) || isPendingLocalDonation(d)) return false;
            const uEmail = (currentUser?.email || '').trim().toLowerCase();
            const dEmail = (d.donor_email || '').trim().toLowerCase();
            return !(uEmail && dEmail === uEmail);
          });
          localDonationsStore = deduplicateDonationsStore([...formattedRemote, ...myRoleFilteredPending, ...otherDonations]).filter(
            d => !isDonationOlderThan24Hours(d)
          );

          const nextSig = JSON.stringify(localDonationsStore);
          if (nextSig !== lastSyncedDonationsSig) {
            lastSyncedDonationsSig = nextSig;
            saveDonationsToStorage();
            notifyDonationChange();
          }

          return deduplicateDonationsStore([...formattedRemote, ...myRoleFilteredPending]);
        }
      }
    } catch (e) {
      console.warn('getMyDonations remote fetch error:', e);
    }

    return this.getLocalDonationsSync(currentUser);
  },



  async getDonorDonations(currentUser) {
    return this.getMyDonations(currentUser);
  },


  async deleteDonation(id) {
    const idStr = String(id);
    deletedDonationIdsSet.add(idStr);
    localDonationsStore = localDonationsStore.filter(d => String(d.id) !== idStr);
    saveDonationsToStorage();
    notifyDonationChange();

    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback(`/api/v1/donor/donations/${id}`, { method: 'DELETE', headers });
      if (res && res.ok) {
        this.getMyDonations().catch(() => {});
        return await res.json();
      }
    } catch (e) {
      console.warn('deleteDonation fallback notice:', e);
    }
    return { success: true };
  },

  async syncAllDonationsFromBackend() {
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/ngo/all-donations', { headers });
      if (res && res.ok) {
        backendDonationsSynced = true;
        const data = await res.json();
        if (Array.isArray(data)) {
          const nowMs = Date.now();
          const pendingTemp = localDonationsStore.filter(
            d => isPendingLocalDonation(d) && (nowMs - (d.posted_timestamp || 0) < 15000)
          );
          if (data.length === 0) {
            localDonationsStore = deduplicateDonationsStore(pendingTemp);
          } else {
            const formattedRemote = data.map(d => {
              const dateObj = parseBackendDate(d.created_at);
              const exactFormattedStr = formatExactDateAndTime(dateObj);
              return {
                id: d.id,
                donor_id: d.donor_id,
                created_at: exactFormattedStr,
                posted_at: exactFormattedStr,
                created_at_raw: d.created_at,
                posted_timestamp: dateObj.getTime(),
                food_name: d.food_name,
                quantity: d.quantity,
                category: d.category,
                expiry_time: d.expiry_time,
                pickup_address: d.pickup_address,
                description: d.description,
                image_url: d.food_image,
                food_image: d.food_image,
                donor_name: d.donor_name || 'Food Donor',
                donor_phone: d.donor_phone || '',
                donor_email: d.donor_email || '',
                claimed_by_id: d.claimed_by_id || null,
                claimed_by_name: d.claimed_by_name || null,
                claimed_by_phone: d.claimed_by_phone || null,
                claimed_by_role: d.claimed_by_role || null,
                claimed_by_email: d.claimed_by_email || null,
                status: d.status || 'available',
              };
            });

            localDonationsStore = deduplicateDonationsStore([...formattedRemote, ...pendingTemp]).filter(
              d => !isDonationOlderThan24Hours(d)
            );
          }
          const nextSig = JSON.stringify(localDonationsStore);
          if (nextSig !== lastSyncedDonationsSig) {
            lastSyncedDonationsSig = nextSig;
            saveDonationsToStorage();
            notifyDonationChange();
          }
        }
      }
    } catch (e) {
      console.warn('syncAllDonationsFromBackend error:', e);
    }
  },

  // NGO & Needer Endpoints
  async getAvailableDonations() {
    loadDonationsFromStorage();
    await this.syncAllDonationsFromBackend();
    return deduplicateDonationsStore(localDonationsStore.filter(d => d.status === 'available' && !deletedDonationIdsSet.has(String(d.id))));
  },






  async acceptDonation(id, claimerUser) {
    const timeStr = formatCurrentTime();
    const todayStr = new Date().toISOString();
    const targetItem = localDonationsStore.find(item => String(item.id) === String(id));
    const foodName = targetItem ? targetItem.food_name : `Meal #${id}`;
    const donorId = targetItem ? targetItem.donor_id : null;
    const donorEmail = targetItem ? targetItem.donor_email : null;
    const donorName = targetItem ? targetItem.donor_name : null;

    const claimerName = claimerUser?.name || claimerUser?.username || 'Community Partner';
    const claimerPhone = claimerUser?.phone || '+91 9876543210';
    const claimerRole = claimerUser?.role ? claimerUser.role.toUpperCase() : 'RECEIVER';

    localDonationsStore = localDonationsStore.map(item => {
      if (String(item.id) === String(id)) {
        return {
          ...item,
          status: 'claimed',
          claimed_at: todayStr,
          claimed_time_str: timeStr,
          day_label: '📅 Today',
          claimed_by_id: claimerUser?.id,
          claimed_by_email: claimerUser?.email,
          claimed_by_name: claimerName,
          claimed_by_phone: claimerPhone,
          claimed_by_role: claimerRole,
        };
      }
      return item;
    });


    localNotificationsStore = [
      {
        id: Date.now(),
        target_user_id: donorId,
        target_user_email: donorEmail,
        target_user_role: 'donor',
        title: '🎉 Food Claimed Alert!',
        message: `${claimerName} (${claimerRole}) claimed your surplus meal '${foodName}'. Contact info: ${claimerPhone}`,
        created_at: `🕒 Posted Today at ${timeStr}`,
        posted_at: `🕒 Posted Today at ${timeStr}`,
      },
      {
        id: Date.now() + 1,
        target_user_id: claimerUser?.id,
        target_user_email: claimerUser?.email,
        target_user_role: claimerUser?.role,
        title: '✅ Food Claim Confirmed!',
        message: `You successfully claimed '${foodName}' from ${donorName || 'Donor'}.`,
        created_at: `🕒 Posted Today at ${timeStr}`,
        posted_at: `🕒 Posted Today at ${timeStr}`,
      },
      ...localNotificationsStore,
    ];
    saveDonationsToStorage();
    notifyDonationChange();

    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback(`/api/v1/ngo/accept/${id}`, { method: 'POST', headers });
      if (res.ok) {
        await this.syncAllDonationsFromBackend();
        return await res.json();
      }
    } catch (e) {
      console.warn('acceptDonation fallback notice:', e);
    }
    return { success: true, message: 'Donation accepted!' };
  },


  async reserveFood(id, claimerUser) {
    if (claimerUser?.role === 'needer') {
      try {
        const headers = await authHeaders();
        await fetchWithFallback(`/api/v1/needer/reserve/${id}`, { method: 'POST', headers });
      } catch (e) {
        console.warn('reserveFood remote note:', e);
      }
    }
    return this.acceptDonation(id, claimerUser);
  },

  getGroupedHistoryDonations(user) {
    loadDonationsFromStorage();
    if (!user) return {};

    const role = (user?.role || 'donor').toLowerCase();
    const userName = (user?.name || '').toLowerCase().trim();
    const userId = user?.id;
    const userEmail = (user?.email || '').toLowerCase().trim();

    const historyItems = localDonationsStore.filter(d => {
      if (!d || deletedDonationIdsSet.has(String(d.id))) return false;
      const isClaimed = d.status === 'claimed' || d.status === 'reserved' || d.status === 'rescued';
      if (!isClaimed) return false;

      if (role === 'donor') {
        const isMyDonation = (
          (d.donor_id && String(d.donor_id) === String(userId)) ||
          (d.donor_email && d.donor_email.toLowerCase().trim() === userEmail && userEmail.length > 0) ||
          (d.donor_name && d.donor_name.toLowerCase().trim() === userName && userName.length > 0)
        );
        return isMyDonation;
      }

      const claimedRole = d.claimed_by_role ? this.inferPartnerRole(d.claimed_by_role) : null;
      if (claimedRole && claimedRole !== role) {
        return false;
      }

      const isMyClaim = (
        (d.claimed_by_id && String(d.claimed_by_id) === String(userId)) ||
        (d.claimed_by_email && d.claimed_by_email.toLowerCase().trim() === userEmail && userEmail.length > 0) ||
        (d.claimed_by_name && d.claimed_by_name.toLowerCase().trim() === userName && userName.length > 0 && d.claimed_by_name !== 'Food Claimer')
      );

      return isMyClaim;
    });

    const grouped = {};
    historyItems.forEach(item => {
      const dateKey = item.day_label || (item.claimed_at ? `📅 ${new Date(item.claimed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : '📅 Today');
      if (!grouped[dateKey]) grouped[dateKey] = [];
      grouped[dateKey].push(item);
    });
    if (Object.keys(grouped).length === 0 && historyItems.length > 0) {
      grouped['📅 Rescued History'] = historyItems;
    }
    return grouped;
  },

  // Notifications
  async getNotifications(user) {
    loadNotificationsFromStorage();
    if (!user) return [];

    try {
      const headers = await authHeaders(user.email, user.role);
      const res = await fetchWithFallback('/api/v1/notifications', { headers });
      if (res && res.ok) {
        backendNotifsSynced = true;
        const data = await res.json();
        if (Array.isArray(data)) {
          if (data.length === 0) {
            localNotificationsStore = [];
          } else {
            const remoteFormatted = data.map(n => ({
              ...n,
              created_at: formatExactDateAndTime(parseBackendDate(n.created_at)),
              posted_at: formatExactDateAndTime(parseBackendDate(n.created_at)),
              user_id: n.user_id,
              target_user_id: n.user_id,
            }));

            const remoteIds = new Set(remoteFormatted.map(d => String(d.id)));
            const extraLocal = localNotificationsStore.filter(d => !remoteIds.has(String(d.id)));
            localNotificationsStore = [...remoteFormatted, ...extraLocal].filter(n => !deletedNotificationIdsSet.has(String(n.id)));
          }
          saveNotificationsToStorage();
        }
      }
    } catch (e) {}

    const nonDeleted = localNotificationsStore.filter(n => !deletedNotificationIdsSet.has(String(n.id)));
    const role = (user.role || '').toLowerCase();
    const userId = String(user.id || '');
    const userEmail = (user.email || '').toLowerCase().trim();

    return nonDeleted.filter(n => {
      const nUserId = String(n.user_id || n.target_user_id || '');
      const nEmail = (n.target_user_email || '').toLowerCase().trim();
      const nRole = (n.target_user_role || '').toLowerCase().trim();
      const roleMatches = !nRole || nRole === role;
      const isMyNotification = (nUserId && nUserId === userId) || (nEmail && nEmail === userEmail && roleMatches);

      if (role === 'donor') {
        return Boolean(isMyNotification);
      }

      // NGO, Volunteer, Needer
      const isBroadcast = Boolean(n.is_broadcast_to_receivers || (n.title && (n.title.includes('New Surplus Food') || n.title.includes('New Food') || n.title.includes('Food Available'))));
      return Boolean(isMyNotification || isBroadcast);
    });
  },

  async deleteNotification(id, user = null) {
    deletedNotificationIdsSet.add(String(id));
    localNotificationsStore = localNotificationsStore.filter(n => String(n.id) !== String(id));
    saveNotificationsToStorage();
    try {
      const headers = await authHeaders(user?.email);
      await fetchWithFallback(`/api/v1/notifications/${id}`, { method: 'DELETE', headers });
    } catch (e) {}
    return { success: true };
  },

  async clearAllNotifications(user = null) {
    localNotificationsStore.forEach(n => deletedNotificationIdsSet.add(String(n.id)));
    localNotificationsStore = [];
    saveNotificationsToStorage();
    try {
      const headers = await authHeaders(user?.email);
      await fetchWithFallback('/api/v1/notifications/clear-all', { method: 'DELETE', headers });
    } catch (e) {}
    return { success: true };
  },









  // Volunteer Pickups
  async getVolunteerPickups() {
    loadDonationsFromStorage();
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/volunteer/pickups', { headers });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch (e) {}
    return localDonationsStore.filter(d => !deletedDonationIdsSet.has(String(d.id)));
  },


  async updatePickupStatus(pickupId, statusStr) {
    localDonationsStore = localDonationsStore.map(item => {
      if (String(item.id) === String(pickupId)) {
        return { ...item, status: statusStr };
      }
      return item;
    });

    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback(`/api/v1/volunteer/pickups/${pickupId}/status?status_str=${statusStr}`, {
        method: 'PUT',
        headers,
      });
      if (res.ok) return await res.json();
    } catch (e) {}
    return { success: true };
  },

  // Admin Metrics
  async getAdminStats() {
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/admin/stats', { headers });
      if (res.ok) return await res.json();
    } catch (e) {}
    return { total_donations: localDonationsStore.length || 12, active_pickups: 3, rescued_meals: 450, total_users: 28 };
  },




  async markAllNotificationsRead() {
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/notifications/read-all', { method: 'PUT', headers });
      if (res.ok) return await res.json();
    } catch (e) {}
    return { success: true };
  },



  // Profile Update & Sync
  async getMe() {
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/auth/me', { headers });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {}
    return null;
  },

  async updateProfile(profileData) {
    try {
      const headers = await authHeaders();
      const res = await fetchWithFallback('/api/v1/auth/profile', {
        method: 'PUT',
        headers,
        body: JSON.stringify(profileData),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('API updateProfile network fallback:', e);
    }
    return null;
  },

  async syncPendingOptimisticDonations() {
    const pending = localDonationsStore.filter(d => isPendingLocalDonation(d) && !d.is_syncing);
    for (const item of pending) {
      item.is_syncing = true;
      try {
        const headers = await authHeaders(item.donor_email);
        let imgStr = item.food_image && typeof item.food_image === 'string' && item.food_image.length < 250000 ? item.food_image : null;
        const payload = {
          food_name: item.food_name,
          quantity: item.quantity,
          category: item.category || 'Vegetarian',
          expiry_time: item.expiry_time || 'Within 4 Hours',
          pickup_address: item.pickup_address,
          description: item.description || '',
          food_image: imgStr,
          donor_email: item.donor_email || '',
        };
        const res = await fetchWithFallback('/api/v1/donor/donations', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (res && res.ok) {
          const saved = await res.json();
          if (saved && saved.id) {
            item.id = saved.id;
            item.donor_id = saved.donor_id || item.donor_id;
            item.donor_name = saved.donor_name || item.donor_name;
            item.donor_phone = saved.donor_phone || item.donor_phone;
            item.donor_email = saved.donor_email || item.donor_email;
            item.is_optimistic = false;
            saveDonationsToStorage();
            notifyDonationChange();
          }
        }
      } catch (e) {
      } finally {
        item.is_syncing = false;
      }
    }
  },
};

// 1.5-Second Live Real-Time Auto-Polling Loop (Syncs Web & Mobile App Instantly)
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    try {
      if (authService && typeof authService.getAllRegisteredUsers === 'function') {
        authService.getAllRegisteredUsers().catch(() => {});
      }
      if (apiService) {
        const user = authService.getStoredUserSync();
        const role = (user?.role || '').toLowerCase();
        if (typeof apiService.syncPendingOptimisticDonations === 'function') {
          apiService.syncPendingOptimisticDonations().catch(() => {});
        }
        if (role === 'donor' && typeof apiService.getMyDonations === 'function') {
          apiService.getMyDonations(user).catch(() => {});
        } else if ((role === 'ngo' || role === 'volunteer' || role === 'needer') && typeof apiService.getAvailableDonations === 'function') {
          apiService.getAvailableDonations().catch(() => {});
        } else if (role === 'admin' && typeof apiService.syncAllDonationsFromBackend === 'function') {
          apiService.syncAllDonationsFromBackend().catch(() => {});
        }
        if (typeof apiService.syncChatsFromBackend === 'function') {
          apiService.syncChatsFromBackend().catch(() => {});
        }
        if (user && typeof apiService.getNotifications === 'function') {
          apiService.getNotifications(user).catch(() => {});
        }
      }
    } catch (e) {}
  }, 1500);
}



export function getFoodItemImage(item) {

  if (!item) return 'https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?w=800&auto=format&fit=crop&q=80';
  
  const customImg = item.food_image || item.image_url || item.donation?.food_image || item.donation?.image_url;
  if (customImg && typeof customImg === 'string' && customImg.trim().length > 10) {
    if (customImg.includes('photo-1563379091339')) {
      return 'https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?w=800&auto=format&fit=crop&q=80';
    }
    return customImg.trim();
  }

  const name = ((item.food_name || item.title || item.donation?.food_name || '') + ' ' + (item.category || item.donation?.category || '')).toLowerCase();

  if (name.includes('biryani') || name.includes('dum')) {
    return 'https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('rice') || name.includes('pulao') || name.includes('fried rice')) {
    return 'https://images.unsplash.com/photo-1512058564366-18510be2db19?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('roti') || name.includes('naan') || name.includes('chapati') || name.includes('curry') || name.includes('thali') || name.includes('meal')) {
    return 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('bakery') || name.includes('bread') || name.includes('cake') || name.includes('bun')) {
    return 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('veg') || name.includes('vegetable') || name.includes('salad')) {
    return 'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('fruit') || name.includes('apple') || name.includes('banana')) {
    return 'https://images.unsplash.com/photo-1619566636858-adf3ef46400b?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('drink') || name.includes('juice') || name.includes('beverage') || name.includes('water')) {
    return 'https://images.unsplash.com/photo-1544145945-f90425340c7e?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('sweet') || name.includes('dessert') || name.includes('laddu') || name.includes('gulab')) {
    return 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?w=800&auto=format&fit=crop&q=80';
  }
  if (name.includes('package') || name.includes('snack') || name.includes('biscuit')) {
    return 'https://images.unsplash.com/photo-1621939514649-280e2ee25f60?w=800&auto=format&fit=crop&q=80';
  }

  return 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=800&auto=format&fit=crop&q=80';
}


