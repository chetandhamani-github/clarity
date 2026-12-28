import { Header, NoNetworkView, Text, useAlert, useToast } from '@/components/ui';
import { useAccounts } from '@/hooks/use-accounts';
import { useMonthlyBillSummary } from '@/hooks/use-bills';
import { useBudgetPlan, useCategorySpending } from '@/hooks/use-budget';
import { useSafeToSpend } from '@/hooks/use-cashflow';
import { useDebtPayoff } from '@/hooks/use-debt-payoff';
import { useFinancialHealth } from '@/hooks/use-financial-health';
import { useGoals } from '@/hooks/use-goals';
import { useInvestments, usePortfolioSummary } from '@/hooks/use-investments';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import {
  useMonthlyTotals,
  useRecurringTransactions,
  useTopMerchants,
  useTransactions,
} from '@/hooks/use-transactions';
import { BillsRepository } from '@/modules/bills/database/bills.repository';
import { buildChatHistoryTurns, buildCopilotContext } from '@/services/ai/copilot-context';
import { chatWithFinancialCopilot } from '@/services/api/ai.api';
import { apiClient } from '@/services/api/client';
import { fetchRemoteConfig } from '@/services/api/config.api';
import { isNetworkError } from '@/services/network/network.service';
import { ChatMessage, useCopilotStore } from '@/store/use-copilot-store';
import { useAppStore } from '@/store/use-app-store';
import { useNetworkStore } from '@/store/use-network-store';
import { ThemeColors, typography, useTheme } from '@/theme';
import { getMonthDateBounds } from '@/utils/category-analytics';
import { getCurrencySymbol } from '@/utils/format';
import { MaterialIcons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';

const SUGGESTED_PROMPTS = [
  'What is my total net worth and investment breakdown?',
  'What are my active recurring subscriptions and payments?',
  'How are my investments and portfolio performing?',
  'Am I meeting my 50/30/20 budget targets?',
  'What are my upcoming bills and debt commitments?',
  'What is my safe-to-spend balance and runway?',
  'How can I save more money this month?',
];

function getActionLabel(actionRoute: string): string {
  if (actionRoute.includes('investments')) return 'View Investments & Portfolio →';
  if (actionRoute.includes('debt-payoff')) return 'Open Debt Payoff Planner →';
  if (actionRoute.includes('cashflow')) return 'View Cashflow & Runway →';
  if (actionRoute.includes('financial-health')) return 'View Financial Health →';
  if (actionRoute.includes('plan')) return 'Open Budget Plan →';
  if (actionRoute.includes('bills')) return 'Manage Bills & Subscriptions →';
  if (actionRoute.includes('goals')) return 'View Savings Goals →';
  if (actionRoute.includes('accounts')) return 'View Bank Accounts →';
  if (actionRoute.includes('analytics')) return 'View Analytics & Recurring →';
  return 'View Transactions →';
}

function ChatMessageBubbleComponent({
  item,
  colors,
  styles,
  onActionPress,
  onRetryPress,
}: {
  item: ChatMessage;
  colors: ThemeColors;
  styles: any;
  onActionPress: (action: string) => void;
  onRetryPress?: (failedQuery: string) => void;
}) {
  const isUser = item.sender === 'user';

  return (
    <View
      style={[
        styles.messageRow,
        isUser ? styles.messageRowUser : styles.messageRowAssistant,
      ]}
    >
      {!isUser && (
        <View style={styles.assistantAvatar}>
          <MaterialIcons name="auto-awesome" size={15} color={colors.onPrimary} />
        </View>
      )}

      <View
        style={[
          styles.bubbleContainer,
          isUser ? styles.bubbleUser : styles.bubbleAssistant,
        ]}
      >
        <Text
          selectable
          style={[styles.messageText, isUser ? styles.messageTextUser : styles.messageTextAssistant]}
        >
          {item.text}
        </Text>

        {item.suggestedAction && (
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => onActionPress(item.suggestedAction!)}
            activeOpacity={0.7}
          >
            <MaterialIcons name="arrow-outward" size={14} color={colors.primary} />
            <Text style={styles.actionBtnText}>{getActionLabel(item.suggestedAction)}</Text>
          </TouchableOpacity>
        )}

        {item.isError && item.failedQuery && onRetryPress && (
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => onRetryPress(item.failedQuery!)}
            activeOpacity={0.7}
          >
            <MaterialIcons name="refresh" size={14} color={colors.error} />
            <Text style={styles.retryBtnText}>Tap to retry</Text>
          </TouchableOpacity>
        )}

        <View style={[styles.timestampContainer, isUser ? styles.timestampContainerUser : styles.timestampContainerAssistant]}>
          <Text style={[styles.timestampText, isUser ? styles.timestampUser : styles.timestampAssistant]}>
            {item.timestamp}
          </Text>
          {isUser && (
            <MaterialIcons
              name="done-all"
              size={14}
              color={colors.onPrimary}
              style={[styles.readReceiptIcon, styles.userMetaMuted]}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const ChatMessageBubble = React.memo(ChatMessageBubbleComponent);

export default function CopilotScreen() {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const router = useRouter();
  const insets = useSafeInsets();
  const { height: windowHeight } = useWindowDimensions();
  const params = useLocalSearchParams<{ month?: string; year?: string }>();
  const { showAlert } = useAlert();
  const { showToast } = useToast();

  const now = new Date();
  const rawMonth = params.month ? parseInt(params.month, 10) : NaN;
  const rawYear = params.year ? parseInt(params.year, 10) : NaN;
  const selectedMonth =
    Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : now.getMonth() + 1;
  const selectedYear =
    Number.isInteger(rawYear) && rawYear >= 1970 && rawYear <= 2100 ? rawYear : now.getFullYear();
  const prevMonth = selectedMonth === 1 ? 12 : selectedMonth - 1;
  const prevYear = selectedMonth === 1 ? selectedYear - 1 : selectedYear;
  useAppStore((state) => state.currency);
  const currencySymbol = getCurrencySymbol();
  const { dateFrom: monthDateFrom, dateTo: monthDateTo } = useMemo(
    () => getMonthDateBounds(selectedMonth, selectedYear),
    [selectedMonth, selectedYear]
  );

  const { totals, isLoading: totalsLoading, refetch: refetchTotals } = useMonthlyTotals(
    selectedMonth,
    selectedYear
  );
  const {
    totals: previousTotals,
    isLoading: prevTotalsLoading,
    refetch: refetchPrevTotals,
  } = useMonthlyTotals(prevMonth, prevYear);
  const { plan, isLoading: planLoading, refetch: refetchPlan } = useBudgetPlan(
    selectedMonth,
    selectedYear
  );
  const { spending, isLoading: spendingLoading, refetch: refetchSpending } = useCategorySpending(
    selectedMonth,
    selectedYear
  );
  const { accounts, isLoading: accountsLoading, refetch: refetchAccounts } = useAccounts();
  const {
    summary: portfolioSummary,
    isLoading: portfolioLoading,
    refetch: refetchPortfolio,
  } = usePortfolioSummary();
  const { holdings, isLoading: holdingsLoading, refetch: refetchHoldings } = useInvestments();
  const {
    data: billSummary,
    isLoading: billsLoading,
    refetch: refetchBills,
  } = useMonthlyBillSummary(selectedMonth, selectedYear);
  const { goals, isLoading: goalsLoading, refetch: refetchGoals } = useGoals();
  const {
    summary: safeToSpendSummary,
    isLoading: safeToSpendLoading,
    refetch: refetchSafeToSpend,
  } = useSafeToSpend();
  const { debts, isLoading: debtsLoading, refetch: refetchDebts } = useDebtPayoff();
  const {
    transactions: recurringTransactions,
    isLoading: recurringLoading,
    refetch: refetchRecurring,
  } = useRecurringTransactions();
  const {
    merchants: topMerchants,
    isLoading: merchantsLoading,
    refetch: refetchMerchants,
  } = useTopMerchants(selectedMonth, selectedYear, 8);
  const recentTxFilter = useMemo(
    () => ({ dateFrom: monthDateFrom, dateTo: monthDateTo, limit: 10 }),
    [monthDateFrom, monthDateTo]
  );
  const {
    transactions: recentTransactions,
    isLoading: recentTxLoading,
    refetch: refetchRecentTx,
  } = useTransactions(recentTxFilter);
  const {
    data: subscriptions = [],
    isLoading: subscriptionsLoading,
    refetch: refetchSubscriptions,
  } = useQuery({
    queryKey: ['bills', 'subscriptions'],
    queryFn: () => BillsRepository.getAllSubscriptions().catch(() => []),
  });
  const {
    report: healthReport,
    isLoading: healthLoading,
    refetch: refetchHealth,
  } = useFinancialHealth(selectedMonth, selectedYear);

  const isContextLoading =
    totalsLoading ||
    prevTotalsLoading ||
    planLoading ||
    spendingLoading ||
    accountsLoading ||
    portfolioLoading ||
    holdingsLoading ||
    billsLoading ||
    goalsLoading ||
    safeToSpendLoading ||
    debtsLoading ||
    recurringLoading ||
    merchantsLoading ||
    recentTxLoading ||
    subscriptionsLoading ||
    healthLoading;

  useFocusEffect(
    useCallback(() => {
      refetchTotals();
      refetchPrevTotals();
      refetchPlan();
      refetchSpending();
      refetchAccounts();
      refetchPortfolio();
      refetchHoldings();
      refetchBills();
      refetchGoals();
      refetchSafeToSpend();
      refetchDebts();
      refetchRecurring();
      refetchMerchants();
      refetchRecentTx();
      refetchSubscriptions();
      refetchHealth();
    }, [
      refetchTotals,
      refetchPrevTotals,
      refetchPlan,
      refetchSpending,
      refetchAccounts,
      refetchPortfolio,
      refetchHoldings,
      refetchBills,
      refetchGoals,
      refetchSafeToSpend,
      refetchDebts,
      refetchRecurring,
      refetchMerchants,
      refetchRecentTx,
      refetchSubscriptions,
      refetchHealth,
    ])
  );

  const isConnected = useNetworkStore((state) => state.isConnected);
  const isChecking = useNetworkStore((state) => state.isChecking);
  const checkConnection = useNetworkStore((state) => state.checkConnection);

  useEffect(() => {
    checkConnection();
  }, [checkConnection]);

  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const textInputRef = useRef<TextInput>(null);
  const isAtBottomRef = useRef(true);
  const initialWindowHeightRef = useRef(windowHeight);

  if (keyboardHeight === 0 && windowHeight > initialWindowHeightRef.current) {
    initialWindowHeightRef.current = windowHeight;
  }

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      flatListRef.current?.scrollToEnd({ animated });
    });
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Warm up backend silently so Render is active when user sends a query
  useEffect(() => {
    apiClient.get('/actuator/health', { timeoutMs: 30000 }).catch(() => {});
    fetchRemoteConfig().catch(() => {});
  }, []);

  const messages = useCopilotStore((state) => state.messages);
  const setMessages = useCopilotStore((state) => state.setMessages);
  const clearMessages = useCopilotStore((state) => state.clearMessages);

  // Unified, anonymized on-device snapshot matching every Clarity module
  const financialContext = useMemo(
    () =>
      buildCopilotContext({
        selectedMonth,
        selectedYear,
        currencySymbol,
        totals,
        previousTotals,
        plan,
        spending,
        accounts,
        portfolioSummary,
        holdings,
        debts,
        billSummary: billSummary ?? null,
        recurringTransactions,
        subscriptions,
        goals,
        safeToSpendSummary,
        healthReport,
        topMerchants,
        recentTransactions,
      }),
    [
      selectedMonth,
      selectedYear,
      currencySymbol,
      totals,
      previousTotals,
      plan,
      spending,
      accounts,
      portfolioSummary,
      holdings,
      debts,
      billSummary,
      recurringTransactions,
      subscriptions,
      goals,
      safeToSpendSummary,
      healthReport,
      topMerchants,
      recentTransactions,
    ]
  );

  const handleSendMessage = useCallback(async (textToSend?: string) => {
    const query = (textToSend ?? inputText).trim();
    if (!query || isSending) return;

    if (isContextLoading) {
      showToast('Still loading your latest financial data. Please try again in a moment.', 'info');
      return;
    }

    if (!isConnected) {
      const isOnline = await checkConnection();
      if (!isOnline) {
        showToast('Cannot send message while offline. Please check your connection.', 'error');
        return;
      }
    }

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setIsSending(true);

    requestAnimationFrame(() => {
      textInputRef.current?.focus();
    });

    setTimeout(() => scrollToEnd(true), 80);

    try {
      const history = buildChatHistoryTurns(messages, 6);
      const response = await chatWithFinancialCopilot({
        message: query,
        financialContextSummary: financialContext,
        history,
      });

      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        sender: 'assistant',
        text: response.reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        suggestedAction: response.suggestedAction,
      };

      setMessages((prev) => [...prev, assistantMsg]);
      scrollToEnd(true);
      setTimeout(() => scrollToEnd(true), 150);
    } catch (err: unknown) {
      if (isNetworkError(err)) {
        useNetworkStore.getState().verifyConnection();
      }
      showToast('Could not reach assistant. Please try again.', 'error');
      const isNet = isNetworkError(err);
      const errorMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        sender: 'assistant',
        text: isNet
          ? "I'm having trouble reaching the Clarity AI server. The cloud service may be waking up or your connection was interrupted."
          : "I couldn't process that query right now. Please check your connection and try again.",
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isError: true,
        failedQuery: query,
      };
      setMessages((prev) => [...prev, errorMsg]);
      scrollToEnd(true);
      setTimeout(() => scrollToEnd(true), 150);
    } finally {
      setIsSending(false);
      requestAnimationFrame(() => {
        textInputRef.current?.focus();
      });
    }
  }, [inputText, isSending, isContextLoading, isConnected, checkConnection, financialContext, messages, scrollToEnd, setMessages, showToast]);

  const handleClearHistory = () => {
    showAlert(
      'Clear Conversation',
      'Are you sure you want to clear this conversation and start fresh?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            clearMessages();
            showToast('Conversation cleared', 'info');
          },
        },
      ]
    );
  };

  const handleActionPress = useCallback((actionRoute: string) => {
    try {
      // Normalize tab routes to stack screen routes so they are cleanly opened from the Copilot stack
      const normalizedRoute = actionRoute
        .replace('/(tabs)/', '/')
        .replace('/(app)/(tabs)/', '/(app)/');
      if (!normalizedRoute.startsWith('/') || normalizedRoute.startsWith('//')) {
        router.navigate('/(app)/plan');
        return;
      }
      router.navigate(normalizedRoute as never);
    } catch {
      router.navigate('/(app)/plan');
    }
  }, [router]);

  const handleRetry = useCallback(
    (failedQuery: string) => {
      handleSendMessage(failedQuery);
    },
    [handleSendMessage]
  );

  const renderMessageItem = useCallback(
    ({ item }: { item: ChatMessage }) => (
      <ChatMessageBubble
        item={item}
        colors={colors}
        styles={styles}
        onActionPress={handleActionPress}
        onRetryPress={handleRetry}
      />
    ),
    [colors, styles, handleActionPress, handleRetry]
  );

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
    const isCloseToBottom = distanceFromBottom < 80;
    isAtBottomRef.current = isCloseToBottom;
    setShowScrollBottom(distanceFromBottom > 150);
  }, []);

  const handleContentSizeChange = useCallback(() => {
    if (isAtBottomRef.current) {
      scrollToEnd(true);
    }
  }, [scrollToEnd]);

  // Extra breathing room gap between chat bar and keyboard
  const KEYBOARD_GAP = 18;

  // Check if Android OS already resized the window (adjustResize)
  const isAndroidWindowResized =
    Platform.OS === 'android' && initialWindowHeightRef.current - windowHeight > 100;

  const androidBottomPadding =
    Platform.OS === 'android' && keyboardHeight > 0
      ? isAndroidWindowResized
        ? KEYBOARD_GAP
        : keyboardHeight + KEYBOARD_GAP
      : 0;

  const topInsetStyle: ViewStyle = { paddingTop: insets.top };
  const chatWrapperStyle: ViewStyle = { paddingBottom: androidBottomPadding };
  const inputBarPaddingStyle: ViewStyle = {
    paddingBottom: keyboardHeight > 0 ? 20 : Math.max(insets.bottom, 28) + 16,
  };

  if (!isConnected && messages.length <= 1) {
    return (
      <View style={[styles.container, topInsetStyle]}>
        <Header showBack title="Clarity Copilot" />
        <NoNetworkView
          variant="fullscreen"
          title="Clarity Copilot Offline"
          message="Clarity AI runs in the cloud and requires an active internet connection to analyze your spending patterns and answer queries. Please check your network and try again."
          onRetry={checkConnection}
          isRetrying={isChecking}
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 18 : 0}
    >
      <View style={[styles.container, topInsetStyle]}>
        <Header
          showBack
          title="Clarity Copilot"
          rightNode={
            <TouchableOpacity
              style={styles.headerActionBtn}
              onPress={handleClearHistory}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialIcons name="delete-sweep" size={22} color={colors.onSurfaceVariant} />
            </TouchableOpacity>
          }
        />

        {!isConnected && (
          <NoNetworkView
            variant="banner"
            message="You're offline. Reconnect to send messages to Copilot."
            onRetry={checkConnection}
            isRetrying={isChecking}
          />
        )}

        <View style={[styles.chatWrapper, chatWrapperStyle]}>
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessageItem}
            contentContainerStyle={styles.messagesList}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            showsVerticalScrollIndicator={false}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            onLayout={() => scrollToEnd(false)}
            onContentSizeChange={handleContentSizeChange}
            maxToRenderPerBatch={10}
            windowSize={7}
            initialNumToRender={10}
            updateCellsBatchingPeriod={50}
            removeClippedSubviews={Platform.OS === 'android'}
            extraData={messages.length}
            ListHeaderComponent={
              <View style={styles.dateSeparatorContainer}>
                <View style={styles.dateSeparatorPill}>
                  <Text style={styles.dateSeparatorText} numberOfLines={1}>Today</Text>
                </View>
              </View>
            }
            ListFooterComponent={
              isSending ? (
                <View style={styles.thinkingContainer}>
                  <View style={styles.assistantAvatar}>
                    <MaterialIcons name="auto-awesome" size={15} color={colors.onPrimary} />
                  </View>
                  <View style={styles.thinkingBubble}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.thinkingText}>Analyzing financial data...</Text>
                  </View>
                </View>
              ) : null
            }
          />

          {/* Floating Scroll to Bottom Button */}
          {showScrollBottom && (
            <TouchableOpacity
              style={styles.scrollBottomFab}
              onPress={() => scrollToEnd(true)}
              activeOpacity={0.8}
            >
              <MaterialIcons name="keyboard-arrow-down" size={24} color={colors.onSurface} />
            </TouchableOpacity>
          )}

          {/* Suggested Prompts Carousel */}
          {messages.length <= 3 && !isSending && (
            <View style={styles.promptsContainer}>
              <Text style={styles.promptsTitle}>Suggested Prompts</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.promptsScroll}
                keyboardShouldPersistTaps="always"
              >
                {SUGGESTED_PROMPTS.map((prompt, index) => (
                  <TouchableOpacity
                    key={index}
                    style={[styles.promptChip, !isConnected && styles.promptChipOffline]}
                    onPress={() => {
                      if (!isConnected) {
                        showToast('Cannot send message while offline. Please check your connection.', 'error');
                        return;
                      }
                      handleSendMessage(prompt);
                    }}
                    activeOpacity={0.7}
                  >
                    <MaterialIcons name="chat-bubble-outline" size={14} color={colors.primary} />
                    <Text style={styles.promptChipText} numberOfLines={1}>{prompt}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Sticky Input Bar */}
          <View style={[styles.inputBarContainer, inputBarPaddingStyle]}>
            <View style={styles.inputInnerWrapper}>
              <TextInput
                ref={textInputRef}
                style={[styles.textInput, !isConnected && styles.textInputOffline]}
                placeholder={
                  !isConnected
                    ? 'Offline — Connect to internet to chat...'
                    : 'Ask about spending, saving, or budget...'
                }
                placeholderTextColor={colors.onSurfaceVariant}
                value={inputText}
                onChangeText={setInputText}
                editable={!isSending}
                multiline
                maxLength={500}
                returnKeyType="send"
                blurOnSubmit={false}
                onFocus={() => {
                  setTimeout(() => {
                    flatListRef.current?.scrollToEnd({ animated: true });
                  }, 100);
                }}
                onSubmitEditing={() => handleSendMessage()}
              />
              <TouchableOpacity
                style={[
                  styles.sendButton,
                  (!inputText.trim() || isSending) && styles.sendButtonDisabled,
                ]}
                onPress={() => {
                  handleSendMessage();
                  textInputRef.current?.focus();
                }}
                disabled={!inputText.trim() || isSending}
                activeOpacity={0.8}
              >
                {isSending ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <MaterialIcons name="arrow-upward" size={20} color={colors.onPrimary} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const getStyles = (colors: ThemeColors) => {
  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    headerActionBtn: {
      padding: 6,
      borderRadius: 20,
    },
    chatWrapper: {
      flex: 1,
    },
    dateSeparatorContainer: {
      alignItems: 'center',
      marginVertical: 12,
    },
    dateSeparatorPill: {
      backgroundColor: colors.surfaceContainerHigh,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: 12,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dateSeparatorText: {
      ...typography.labelMd,
      fontSize: 11,
      color: colors.onSurfaceVariant,
    },
    messagesList: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 8,
    },
    messageRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      marginBottom: 10,
    },
    messageRowUser: {
      justifyContent: 'flex-end',
    },
    messageRowAssistant: {
      justifyContent: 'flex-start',
    },
    assistantAvatar: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 2,
    },
    bubbleContainer: {
      maxWidth: '80%',
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 8,
    },
    bubbleUser: {
      backgroundColor: colors.primary,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomLeftRadius: 18,
      borderBottomRightRadius: 4,
    },
    bubbleAssistant: {
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderTopLeftRadius: 4,
      borderTopRightRadius: 18,
      borderBottomLeftRadius: 18,
      borderBottomRightRadius: 18,
    },
    messageText: {
      ...typography.bodyMd,
      lineHeight: 22,
    },
    messageTextUser: {
      color: colors.onPrimary,
    },
    messageTextAssistant: {
      color: colors.onSurface,
    },
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surfaceContainerHigh,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 12,
      marginTop: 8,
      alignSelf: 'flex-start',
    },
    actionBtnText: {
      ...typography.labelMd,
      color: colors.primary,
      fontWeight: '700',
    },
    retryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.errorContainer,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 12,
      marginTop: 8,
      alignSelf: 'flex-start',
    },
    retryBtnText: {
      ...typography.labelMd,
      color: colors.onErrorContainer,
      fontWeight: '700',
    },
    timestampContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      marginTop: 4,
    },
    timestampContainerUser: {
      justifyContent: 'flex-end',
      alignSelf: 'flex-end',
    },
    timestampContainerAssistant: {
      justifyContent: 'flex-start',
      alignSelf: 'flex-start',
    },
    timestampText: {
      ...typography.labelMd,
      fontSize: 10,
    },
    timestampUser: {
      color: colors.onPrimary,
      opacity: 0.75,
    },
    userMetaMuted: {
      opacity: 0.75,
    },
    timestampAssistant: {
      color: colors.onSurfaceVariant,
    },
    readReceiptIcon: {
      marginLeft: 1,
    },
    scrollBottomFab: {
      position: 'absolute',
      right: 16,
      bottom: 70,
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.outlineVariant,
      zIndex: 10,
    },
    thinkingContainer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      marginBottom: 10,
    },
    thinkingBubble: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 18,
      borderBottomLeftRadius: 4,
    },
    thinkingText: {
      ...typography.bodyMd,
      fontSize: 13,
      color: colors.onSurfaceVariant,
    },
    promptsContainer: {
      paddingHorizontal: 16,
      paddingBottom: 6,
    },
    promptsTitle: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      marginBottom: 6,
      fontWeight: '600',
    },
    promptsScroll: {
      gap: 8,
    },
    promptChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 16,
    },
    promptChipOffline: {
      opacity: 0.5,
    },
    promptChipText: {
      ...typography.bodyMd,
      fontSize: 13,
      color: colors.onSurface,
    },
    inputBarContainer: {
      paddingHorizontal: 16,
      paddingTop: 8,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.outlineVariant,
    },
    inputInnerWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingHorizontal: 12,
      paddingVertical: 4,
      minHeight: 46,
    },
    textInput: {
      flex: 1,
      ...typography.bodyMd,
      color: colors.onSurface,
      maxHeight: 100,
      paddingVertical: 8,
      paddingHorizontal: 8,
    },
    textInputOffline: {
      opacity: 0.7,
    },
    sendButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendButtonDisabled: {
      opacity: 0.4,
    },
  });
  return styles;
};
