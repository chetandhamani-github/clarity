import React, { useEffect, useMemo, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { Text, useToast } from '@/components/ui';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { useAppStore } from '@/store/use-app-store';
import { ThemeColors, typography, useTheme } from '@/theme';
import { formatCurrencyPrivacy, getCurrencySymbol } from '@/utils/format';
import { getCategoryIcon } from '@/utils/icons';
import type { BucketType, CategorySpending } from '@/types';

const BUCKET_COLORS: Record<BucketType, string> = {
  needs: '#3B82F6',
  wants: '#EC4899',
  savings: '#10B981',
};

interface CategoryCapModalProps {
  visible: boolean;
  category: CategorySpending | null;
  lastMonthSpent?: number;
  periodLabel?: string;
  onClose: () => void;
  onSave: (category: CategorySpending, amount: number) => void;
  onRemove?: (category: CategorySpending) => void;
  onViewDetails?: (category: CategorySpending) => void;
  isSaving?: boolean;
}

export function CategoryCapModal({
  visible,
  category,
  lastMonthSpent,
  periodLabel = 'this month',
  onClose,
  onSave,
  onRemove,
  onViewDetails,
  isSaving = false,
}: CategoryCapModalProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const insets = useSafeInsets();
  const { showToast } = useToast();
  const hideBalances = useAppStore((state) => state.hideBalances);
  const [inputAmount, setInputAmount] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    if (visible && category) {
      setInputAmount(category.limit > 0 ? String(category.limit) : '');
    }
  }, [visible, category]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const bucketColor = category ? BUCKET_COLORS[category.bucketType] : colors.primary;

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  const handleSave = () => {
    if (!category || isSaving) return;
    const trimmed = inputAmount.trim().replace(/,/g, '');
    if (!trimmed) {
      Keyboard.dismiss();
      onSave(category, 0);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast('Enter a valid non-negative cap amount', 'error');
      return;
    }
    Keyboard.dismiss();
    onSave(category, Math.round(parsed * 100) / 100);
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.backdrop, { paddingTop: insets.top }]}
      >
        <TouchableOpacity style={styles.backdropTouch} activeOpacity={1} onPress={handleClose} />
        <View
          style={[
            styles.sheet,
            keyboardVisible
              ? styles.sheetKeyboardOpen
              : { paddingBottom: Math.max(insets.bottom, 20) + 12 },
          ]}
        >
          {category && (
            <>
              <View style={styles.handle} />
              <ScrollView
                bounces={false}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.sheetScrollContent}
              >
                <View style={styles.header}>
                  <View style={styles.titleRow}>
                    <View style={[styles.iconCircle, { backgroundColor: bucketColor + '18' }]}>
                      <MaterialIcons
                        name={getCategoryIcon(category.category)}
                        size={22}
                        color={bucketColor}
                      />
                    </View>
                    <View style={styles.titleTextWrap}>
                      <Text style={styles.title} numberOfLines={1}>
                        {category.category}
                      </Text>
                      <Text style={styles.subtitle} numberOfLines={1}>
                        Spent {periodLabel}:{' '}
                        {formatCurrencyPrivacy(category.spent, false, hideBalances)}
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity style={styles.closeBtn} onPress={handleClose}>
                    <MaterialIcons name="close" size={20} color={colors.onSurfaceVariant} />
                  </TouchableOpacity>
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Monthly Spending Cap</Text>
                  <View style={styles.amountRow}>
                    <Text style={styles.currencyPrefix}>{getCurrencySymbol()}</Text>
                    <TextInput
                      style={styles.amountInput}
                      keyboardType="decimal-pad"
                      returnKeyType="done"
                      onSubmitEditing={handleSave}
                      placeholder="0"
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={inputAmount}
                      onChangeText={setInputAmount}
                      autoFocus
                    />
                  </View>
                </View>

                <View style={styles.pillsRow}>
                  {lastMonthSpent !== undefined && lastMonthSpent > 0 && (
                    <TouchableOpacity
                      style={[styles.pill, styles.suggestionPill]}
                      onPress={() => setInputAmount(String(Math.ceil(lastMonthSpent / 100) * 100))}
                    >
                      <Text style={styles.suggestionPillText}>
                        Match Last Mo ({formatCurrencyPrivacy(Math.ceil(lastMonthSpent / 100) * 100, false, hideBalances)})
                      </Text>
                    </TouchableOpacity>
                  )}
                  {[500, 1000, 2000, 5000].map((inc) => (
                    <TouchableOpacity
                      key={inc}
                      style={styles.pill}
                      onPress={() => {
                        const current = Number(inputAmount.replace(/,/g, ''));
                        const base = Number.isFinite(current) && current > 0 ? current : 0;
                        setInputAmount(String(base + inc));
                      }}
                    >
                      <Text style={styles.pillText}>+{getCurrencySymbol()}{inc}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity style={styles.pill} onPress={() => setInputAmount('')}>
                    <Text style={[styles.pillText, { color: colors.error }]}>Clear</Text>
                  </TouchableOpacity>
                </View>

                {onViewDetails && (
                  <TouchableOpacity
                    style={styles.detailsLink}
                    onPress={() => {
                      handleClose();
                      onViewDetails(category);
                    }}
                  >
                    <MaterialIcons name="insights" size={16} color={colors.primary} />
                    <Text style={styles.detailsLinkText}>View spending breakdown & transactions</Text>
                    <MaterialIcons name="chevron-right" size={18} color={colors.primary} />
                  </TouchableOpacity>
                )}

                <View style={styles.actionsRow}>
                  {category.limit > 0 && onRemove && (
                    <TouchableOpacity
                      style={[styles.removeBtn, isSaving && styles.dimmedBtn]}
                      disabled={isSaving}
                      onPress={() => {
                        if (isSaving) return;
                        Keyboard.dismiss();
                        onRemove(category);
                      }}
                    >
                      <Text style={styles.removeBtnText} numberOfLines={1}>Remove Cap</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[styles.saveBtn, isSaving && styles.dimmedBtn]}
                    disabled={isSaving}
                    onPress={handleSave}
                  >
                    <Text style={styles.saveBtnText}>{isSaving ? 'Saving...' : 'Save Cap'}</Text>
                  </TouchableOpacity>
                </View>
              </ScrollView>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const getStyles = (colors: ThemeColors) => {
  const styles = StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
    backdropTouch: {
      flex: 1,
    },
    sheetKeyboardOpen: {
      paddingBottom: 16,
    },
    dimmedBtn: {
      opacity: 0.6,
    },
    sheet: {
      backgroundColor: colors.surfaceContainerLowest,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 12,
      maxHeight: '90%',
    },
    sheetScrollContent: {
      gap: 16,
      paddingTop: 10,
      paddingBottom: 2,
    },
    handle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.outlineVariant,
      alignSelf: 'center',
      marginBottom: 4,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flex: 1,
    },
    titleTextWrap: {
      flex: 1,
    },
    iconCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      ...typography.headlineSm,
      fontSize: 18,
      lineHeight: 24,
      color: colors.onSurface,
    },
    subtitle: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
      marginTop: 2,
    },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.surfaceContainerLow,
      alignItems: 'center',
      justifyContent: 'center',
    },
    inputGroup: {
      gap: 8,
    },
    inputLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
    },
    amountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingHorizontal: 14,
      height: 54,
      gap: 8,
    },
    currencyPrefix: {
      ...typography.headlineSm,
      color: colors.onSurfaceVariant,
    },
    amountInput: {
      flex: 1,
      ...typography.headlineSm,
      color: colors.onSurface,
      paddingVertical: 0,
    },
    pillsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    pill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 20,
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
    },
    pillText: {
      ...typography.labelSm,
      color: colors.onSurface,
    },
    suggestionPill: {
      backgroundColor: colors.primaryContainer,
      borderColor: colors.primaryContainer,
    },
    suggestionPillText: {
      ...typography.labelSm,
      color: colors.onPrimaryContainer,
    },
    detailsLink: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: colors.surfaceContainerLow,
    },
    detailsLinkText: {
      ...typography.labelMd,
      color: colors.primary,
      flex: 1,
    },
    actionsRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 4,
    },
    removeBtn: {
      paddingHorizontal: 16,
      height: 48,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.error,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    removeBtnText: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 13,
      color: colors.error,
      flexShrink: 0,
    },
    saveBtn: {
      flex: 1,
      height: 48,
      borderRadius: 14,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 14,
      color: colors.onPrimary,
    },
  });
  return styles;
};
