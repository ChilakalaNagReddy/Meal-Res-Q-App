import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, Image, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { apiService } from '../services/apiService';

export function UserProfileHeader({ user, onLogout }) {
  const { colors } = useTheme();
  const { t } = useLanguage();
  let navigation = null;
  let route = null;
  try {
    navigation = useNavigation();
    route = useRoute();
  } catch (e) {}

  const [directAlert, setDirectAlert] = useState({ count: 0, latest: null });
  const [commAlert, setCommAlert] = useState({ count: 0, latest: null });
  const [dismissedDirectId, setDismissedDirectId] = useState(null);
  const [dismissedCommId, setDismissedCommId] = useState(null);

  useEffect(() => {
    if (!user) return;
    const refreshAlerts = () => {
      setDirectAlert(apiService.getUnreadDonationChatSummary(user));
      setCommAlert(apiService.getUnreadCommunityChatSummary(user));
    };
    refreshAlerts();
    const unsub = apiService.subscribeToDonations(refreshAlerts);
    const interval = setInterval(refreshAlerts, 1500);
    return () => {
      if (unsub) unsub();
      if (interval) clearInterval(interval);
    };
  }, [user?.id, user?.email, user?.role]);


  if (!user) return null;

  const roleLabels = {
    donor: 'Food Donor 🌿',
    ngo: 'NGO / Charity 🏢',
    volunteer: 'Volunteer 🚲',
    needer: 'Person in Need 🤝',
    admin: 'System Admin 🛡️',
  };

  const roleColors = {
    donor: colors.accentDonor,
    ngo: colors.accentNgo,
    volunteer: colors.accentVol,
    needer: colors.accentNeeder,
    admin: colors.accentAdmin,
  };

  const activeColor = roleColors[user.role] || colors.primary;

  return (
    <View style={[styles.container, { backgroundColor: colors.surface, borderColor: colors.surfaceBorder }]}>
      <View style={styles.topRow}>
        <View style={styles.avatarWrapper}>
          {user.profile_image ? (
            <Image source={{ uri: user.profile_image }} style={styles.avatarImage} />
          ) : (
            <View style={[styles.avatarCircle, { backgroundColor: `${activeColor}25`, borderColor: activeColor }]}>
              <Text style={[styles.avatarInitials, { color: activeColor }]}>
                {(user.name || 'U').charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.infoCol}>
          <View style={styles.nameRoleRow}>
            <Text style={[styles.userName, { color: colors.textPrimary }]} numberOfLines={1}>
              {user.name || 'User'}
            </Text>
            <View style={[styles.roleBadge, { backgroundColor: `${activeColor}20`, borderColor: activeColor }]}>
              <Text style={[styles.roleBadgeText, { color: activeColor }]}>
                {roleLabels[user.role] || user.role}
              </Text>
            </View>
          </View>

          <Text style={[styles.detailText, { color: colors.textSecondary }]} numberOfLines={1}>
            📧 {user.email}
          </Text>
          <Text style={[styles.detailText, { color: colors.textSecondary }]} numberOfLines={1}>
            📱 {user.phone || '+91 9876543210'}
          </Text>
          <Text style={[styles.detailText, { color: colors.textSecondary }]} numberOfLines={1}>
            📍 {user.address || 'Registered Location'}
          </Text>
        </View>

        {onLogout && (
          <TouchableOpacity
            style={[styles.logoutBtn, { backgroundColor: 'rgba(239, 68, 68, 0.12)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 }]}
            onPress={onLogout}
          >
            <Text style={{ fontSize: 16 }}>🚪</Text>
            <Text style={{ fontSize: 10, color: colors.error, fontWeight: '800', marginTop: 2 }}>{t('logout')}</Text>
          </TouchableOpacity>
        )}


      </View>

      {directAlert.count > 0 && directAlert.latest && dismissedDirectId !== (directAlert.latest.client_msg_id || directAlert.latest.id) ? (() => {
        const directAvatar = apiService.getUserProfileImage(
          directAlert.latest.senderEmail,
          directAlert.latest.senderRole,
          directAlert.latest.senderName,
          directAlert.latest.senderProfileImage
        );
        return (
          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.alertBanner}
            onPress={() => {
              if (route?.name !== 'Dashboard' && navigation?.navigate) {
                navigation.navigate('Dashboard');
              }
            }}
          >
            {directAvatar ? <Image source={{ uri: directAvatar }} style={styles.alertAvatar} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={styles.alertTitle} numberOfLines={1}>
                🔔 Dashboard Message ({directAlert.count}) • {directAlert.latest.senderName} ({directAlert.latest.food_name})
              </Text>
              <Text style={[styles.alertMsg, { color: colors.textSecondary }]} numberOfLines={1}>
                {directAlert.latest.text}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.alertClose}
              onPress={(e) => {
                e?.stopPropagation?.();
                setDismissedDirectId(directAlert.latest.client_msg_id || directAlert.latest.id);
              }}
            >
              <Text style={{ color: colors.textMuted, fontWeight: '800', fontSize: 13 }}>✕</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        );
      })() : null}

      {commAlert.count > 0 && commAlert.latest && dismissedCommId !== (commAlert.latest.client_msg_id || commAlert.latest.id) && route?.name !== 'Chat' ? (() => {
        const commAvatar = apiService.getUserProfileImage(
          commAlert.latest.senderEmail,
          commAlert.latest.senderRole,
          commAlert.latest.senderName,
          commAlert.latest.senderProfileImage
        );
        return (
          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.alertBanner, { borderColor: '#3b82f6', backgroundColor: 'rgba(59, 130, 246, 0.12)' }]}
            onPress={() => navigation?.navigate && navigation.navigate('Chat')}
          >
            {commAvatar ? <Image source={{ uri: commAvatar }} style={[styles.alertAvatar, { borderColor: '#3b82f6' }]} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={[styles.alertTitle, { color: '#3b82f6' }]} numberOfLines={1}>
                💬 Common Chat ({commAlert.count}) • {commAlert.latest.senderName}
              </Text>
              <Text style={[styles.alertMsg, { color: colors.textSecondary }]} numberOfLines={1}>
                {commAlert.latest.text}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.alertClose}
              onPress={(e) => {
                e?.stopPropagation?.();
                setDismissedCommId(commAlert.latest.client_msg_id || commAlert.latest.id);
              }}
            >
              <Text style={{ color: colors.textMuted, fontWeight: '800', fontSize: 13 }}>✕</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        );
      })() : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },


  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  avatarInitials: {
    fontSize: 22,
    fontWeight: '800',
  },
  infoCol: {
    flex: 1,
    justifyContent: 'center',
  },
  nameRoleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
    flexWrap: 'wrap',
  },
  userName: {
    fontSize: 17,
    fontWeight: '800',
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    borderWidth: 1,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  detailText: {
    fontSize: 12,
    marginTop: 2,
  },
  logoutBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#10b981',
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    gap: 8,
  },
  alertTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#10b981',
  },
  alertMsg: {
    fontSize: 12,
    marginTop: 2,
  },
  alertClose: {
    padding: 4,
  },
  alertAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#10b981',
  },
});
