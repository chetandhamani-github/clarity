import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Linking,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Text, Header, useToast, useAlert, BillDetailSkeleton } from '@/components/ui';
import { typography, useTheme, radius } from '@/theme';
import { useAppStore } from '@/store/use-app-store';
import { formatCurrencyPrivacy } from '@/utils/format';
import { getLocalTodayYmd } from '@/utils/date';
import { getBillerBranding } from '@/utils/icons';
import { useBills } from '../hooks/useBills';
import { getBillSourceLabel } from '../utils/bill-helpers';
import { BillStatusBadge } from '../components/BillStatusBadge';

export function BillDetailsScreen() {
  const { colors } = useTheme();
  const insets = useSafeInsets();
  const router = useRouter();
  const { hideBalances } = useAppStore();
  const { showToast } = useToast();
  const { showAlert } = useAlert();

  const { billId } = useLocalSearchParams<{ billId: string }>();
  const { allBills, isLoading, markBillPaid, deleteBill, updateBill } = useBills();

  const bill = allBills.find((b) => b.id === billId);

  // Show pixel-perfect skeleton only while initial fetch is loading
  if (isLoading && !bill) {
    return <BillDetailSkeleton />;
  }

  if (!bill) {
    return (
      <View style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
        <Header title="Bill Details" showBack />
        <View style={styles.notFoundContainer}>
          <MaterialIcons name="receipt-long" size={48} color={colors.onSurfaceVariant} />
          <Text style={[styles.notFoundText, { color: colors.onSurface }]}>Bill Not Found</Text>
          <TouchableOpacity style={[styles.backButton, { backgroundColor: colors.primary }]} onPress={() => router.back()}>
            <Text style={[styles.backButtonText, { color: colors.onPrimary }]}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const branding = getBillerBranding(bill.provider || bill.title, bill.category);
  const isPaid = bill.status === 'paid';

  const handlePayOnline = async () => {
    if (!bill.paymentUrl) return;
    const trimmed = bill.paymentUrl.trim();
    if (!/^(https:\/\/|upi:\/\/)/i.test(trimmed)) {
      showToast('Unsupported payment link scheme', 'error');
      return;
    }
    try {
      await Linking.openURL(trimmed);
    } catch {
      showToast('Could not open payment link', 'error');
    }
  };

  const handleMarkPaid = async () => {
    try {
      await markBillPaid(bill.id);
      showToast(`${bill.title} marked as paid`, 'success');
      router.back();
    } catch {
      showToast('Failed to mark bill as paid', 'error');
    }
  };

  const handleMarkUnpaid = async () => {
    try {
      const revertedStatus = bill.dueDate < getLocalTodayYmd() ? 'overdue' : 'upcoming';
      await updateBill(bill.id, {
        status: revertedStatus,
        lastPaidDate: null,
        paidTransactionId: null,
      });
      showToast(
        revertedStatus === 'overdue' ? 'Marked as overdue' : 'Marked as upcoming',
        'info'
      );
    } catch {
      showToast('Failed to update status', 'error');
    }
  };

  const handleDelete = () => {
    showAlert('Delete Bill', `Are you sure you want to delete ${bill.title}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteBill(bill.id);
          showToast('Bill deleted', 'success');
          router.back();
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
      <Header
        title="Bill Details"
        showBack
        rightNode={
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={() => router.navigate({ pathname: '/(app)/add-bill', params: { billId: bill.id } })}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialIcons name="edit" size={20} color={colors.onSurface} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={handleDelete}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialIcons name="delete-outline" size={20} color={colors.error} />
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Hero Banner */}
        <View
          style={[
            styles.heroCard,
            {
              backgroundColor: colors.surfaceContainerLow,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <View style={[styles.heroIconBox, { backgroundColor: branding.backgroundColor }]}>
            <MaterialIcons name={branding.icon as any} size={30} color={branding.color} />
          </View>

          <Text style={[styles.heroTitle, { color: colors.onSurface }]}>{bill.title}</Text>
          {bill.provider && bill.provider !== bill.title ? (
            <Text style={[styles.heroProvider, { color: colors.onSurfaceVariant }]}>{bill.provider}</Text>
          ) : null}

          <Text style={[styles.heroAmount, { color: colors.onSurface }]} numberOfLines={1} adjustsFontSizeToFit>
            {formatCurrencyPrivacy(bill.amount, false, hideBalances)}
          </Text>

          <View style={styles.heroBadgeRow}>
            <BillStatusBadge
              status={bill.status}
              dueDate={bill.dueDate}
              lastPaidDate={bill.lastPaidDate}
              size="md"
            />
            {bill.isRecurring && (
              <View style={[styles.recurringPill, { backgroundColor: colors.surfaceContainerHighest }]}>
                <MaterialIcons name="repeat" size={13} color={colors.onSurfaceVariant} />
                <Text style={[styles.recurringPillText, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                  {bill.frequency.charAt(0).toUpperCase() + bill.frequency.slice(1)}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Information Table */}
        <View
          style={[
            styles.sectionCard,
            {
              backgroundColor: colors.surfaceContainerLow,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}>BILL DETAILS</Text>

          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Category</Text>
            <Text style={[styles.infoValue, { color: colors.onSurface }]}>
              {bill.category.replace('_', ' ').toUpperCase()}
            </Text>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />

          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Due Date</Text>
            <Text style={[styles.infoValue, { color: colors.onSurface }]}>{bill.dueDate}</Text>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />

          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Alert Reminder</Text>
            <Text style={[styles.infoValue, { color: colors.onSurface }]}>
              {bill.reminderDays === 0
                ? 'On Due Date'
                : `${bill.reminderDays} Day${bill.reminderDays > 1 ? 's' : ''} Before`}
            </Text>
          </View>

          {bill.accountReference ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Account Reference</Text>
                <Text style={[styles.infoValue, { color: colors.onSurface }]}>{bill.accountReference}</Text>
              </View>
            </>
          ) : null}

          {bill.minAmount ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Minimum Amount Due</Text>
                <Text style={[styles.infoValue, { color: colors.onSurface }]}>
                  {formatCurrencyPrivacy(bill.minAmount, false, hideBalances)}
                </Text>
              </View>
            </>
          ) : null}

          <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />

          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Source</Text>
            <Text style={[styles.infoValue, { color: colors.onSurface }]}>{getBillSourceLabel(bill.source)}</Text>
          </View>

          {bill.lastPaidDate ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} />
              <View style={styles.infoRow}>
                <Text style={[styles.infoLabel, { color: colors.onSurfaceVariant }]}>Last Paid Date</Text>
                <Text style={[styles.infoValue, styles.lastPaidValue]}>
                  {bill.lastPaidDate}
                </Text>
              </View>
            </>
          ) : null}
        </View>

        {/* Payment Link Box */}
        {bill.paymentUrl ? (
          <View
            style={[
              styles.sectionCard,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}>PAYMENT LINK</Text>
            <TouchableOpacity
              style={[
                styles.urlRow,
                {
                  backgroundColor: colors.surfaceContainerLowest,
                  borderColor: colors.outlineVariant,
                },
              ]}
              onPress={handlePayOnline}
              activeOpacity={0.8}
            >
              <MaterialIcons name="link" size={20} color={colors.primary} />
              <Text style={[styles.urlText, { color: colors.primary }]} numberOfLines={1}>
                {bill.paymentUrl}
              </Text>
              <MaterialIcons name="open-in-new" size={16} color={colors.primary} />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Notes */}
        {bill.notes ? (
          <View
            style={[
              styles.sectionCard,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}>NOTES</Text>
            <Text style={[styles.notesText, { color: colors.onSurface }]}>{bill.notes}</Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View
        style={[
          styles.bottomBar,
          {
            backgroundColor: colors.surfaceContainerLow,
            borderTopColor: colors.outlineVariant,
            paddingBottom: Math.max(insets.bottom, 28) + 16,
          },
        ]}
      >
        {bill.paymentUrl && !isPaid ? (
          <TouchableOpacity
            style={[
              styles.payOnlineBtn,
              {
                backgroundColor: colors.surfaceContainerHighest,
                borderColor: colors.outlineVariant,
              },
            ]}
            onPress={handlePayOnline}
            activeOpacity={0.85}
          >
            <MaterialIcons name="open-in-new" size={18} color={colors.onSurface} />
            <Text style={[styles.payOnlineBtnText, { color: colors.onSurface }]}>PAY ONLINE</Text>
          </TouchableOpacity>
        ) : null}

        {!isPaid ? (
          <TouchableOpacity
            style={[
              styles.primaryActionBtn,
              { backgroundColor: colors.primary },
              bill.paymentUrl && styles.primaryActionBtnWide,
            ]}
            onPress={handleMarkPaid}
            activeOpacity={0.85}
          >
            <MaterialIcons name="check" size={20} color={colors.onPrimary} />
            <Text style={[styles.primaryActionBtnText, { color: colors.onPrimary }]}>MARK AS PAID</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.unpaidBtn,
              {
                backgroundColor: colors.surfaceContainerLowest,
                borderColor: colors.outlineVariant,
              },
            ]}
            onPress={handleMarkUnpaid}
            activeOpacity={0.85}
          >
            <MaterialIcons name="undo" size={18} color={colors.onSurface} />
            <Text style={[styles.unpaidBtnText, { color: colors.onSurface }]}>Mark as Upcoming</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerIconButton: {
    padding: 6,
    borderRadius: 8,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 6,
  },
  lastPaidValue: {
    color: '#10b981',
  },
  primaryActionBtnWide: {
    flex: 1.2,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 16,
  },
  heroCard: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  heroIconBox: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  heroTitle: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 20,
    textAlign: 'center',
  },
  heroProvider: {
    ...typography.bodyMd,
    fontSize: 13,
    marginTop: 2,
  },
  heroAmount: {
    ...typography.displayLg,
    fontFamily: 'Manrope_700Bold',
    fontSize: 32,
    marginVertical: 10,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  recurringPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    flexShrink: 0,
  },
  recurringPillText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 12,
    lineHeight: 16,
  },
  sectionCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 16,
  },
  sectionTitle: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    letterSpacing: Platform.OS === 'ios' ? 0.8 : 0,
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  infoLabel: {
    ...typography.bodyMd,
    fontSize: 13,
  },
  infoValue: {
    ...typography.bodyMd,
    fontWeight: '700',
    fontSize: 13,
  },
  divider: {
    height: 1,
    marginVertical: 10,
  },
  urlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
  },
  urlText: {
    flex: 1,
    ...typography.bodyMd,
    fontSize: 12,
  },
  notesText: {
    ...typography.bodyMd,
    fontSize: 13,
    lineHeight: 19,
  },
  notFoundContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
  },
  notFoundText: {
    ...typography.headlineSm,
    marginTop: 12,
    marginBottom: 20,
  },
  backButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  backButtonText: {
    fontWeight: '700',
  },
  bottomBar: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
    flexDirection: 'row',
    gap: 10,
  },
  payOnlineBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    paddingVertical: 12,
    borderRadius: 12,
  },
  payOnlineBtnText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
    lineHeight: 18,
  },
  primaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
  },
  primaryActionBtnText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
    lineHeight: 18,
  },
  unpaidBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    paddingVertical: 12,
    borderRadius: 12,
  },
  unpaidBtnText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
    lineHeight: 18,
  },
});

