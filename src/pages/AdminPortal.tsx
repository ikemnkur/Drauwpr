import { useEffect, useMemo, useState } from 'react';
import { Activity, CreditCard, Database, FileCheck2, Flame, HandCoins, Megaphone, RefreshCw, Shield, TerminalSquare, UserCheck, X } from 'lucide-react';

const API_ROOT = String(import.meta.env.VITE_API_URL || '').trim();
const ADMIN_BASE = API_ROOT ? `${API_ROOT}/admin` : '/admin-api';
const SERVER_ORIGIN = API_ROOT || 'http://localhost:5000';
const PROMO_MEDIA_ORIGIN = String(import.meta.env.VITE_PROMO_MEDIA_ORIGIN || 'https://media.drauwper.com').trim().replace(/\/+$/, '');
const PROMO_MEDIA_DEV_ORIGIN = String(import.meta.env.VITE_PROMO_MEDIA_DEV_ORIGIN || SERVER_ORIGIN).trim().replace(/\/+$/, '');

type AdminTab = 'overview' | 'logs' | 'database' | 'moderation' | 'verifications' | 'promos' | 'drops' | 'purchases' | 'subscriptions' | 'redeems';
type DropModalTab = 'basic' | 'technical' | 'pricing' | 'scheduling' | 'contributions' | 'burn' | 'engagement' | 'media';

type LogType = 'all' | 'info' | 'warn' | 'error';

type LogEntry = {
  type: 'info' | 'warn' | 'error';
  message: string;
  timestamp: string | number;
};

type OverviewResponse = {
  ok: boolean;
  uptime: { pretty: string };
  memory: { rss: number; heapUsed: number; heapTotal: number; external: number };
  analytics: { visitors: number; users: number; totalRequests: number; topEndpoints: Array<{ endpoint: string; count: number }> };
  process: { pid: number; node: string; platform: string; arch: string; env: string };
  db: { status: string; message: string };
};

type DbStatsResponse = {
  databaseSize: number;
  totalTables: number;
  activeConnections: number;
  databaseName?: string;
  tables: Array<{ table_name?: string; name?: string; table_rows?: number; rows?: number; size_mb?: number; size?: string }>;
};

type DbTablesResponse = {
  tables: Array<{ name: string; rows: number; size: string; engine?: string; create_time?: string; update_time?: string }>;
};

type DbRowsResponse = {
  records: Array<Record<string, unknown>>;
  total: number;
  limit: number;
  offset: number;
};

type DbQueryResponse = {
  success?: boolean;
  results?: Array<Record<string, unknown>>;
  rowCount?: number;
};

type ModerationReport = {
  id: number;
  reporterUsername?: string;
  reporterId?: string;
  targetType: string;
  targetId: string;
  targetUsername?: string;
  type: string;
  status: string;
  description?: string;
  moderatorNote?: string;
};

type ModerationFeedback = {
  id: number;
  username?: string;
  title?: string;
  feedbackType?: string;
  message?: string;
};

type ModerationBannedUser = {
  id: string;
  username?: string;
  email?: string;
  banReason?: string;
};

type ModerationResponse = {
  ok: boolean;
  counts: { unresolvedReports: number; feedback: number; bannedUsers: number };
  reports: ModerationReport[];
  feedback: ModerationFeedback[];
  bannedUsers: ModerationBannedUser[];
};

type VerificationItem = {
  id: string;
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  phoneNumber?: string;
  birthDate?: string;
  credits?: number;
  accountType?: string;
  verificationDocsStatus: string;
  verificationDocsNotes?: string;
  createdAt?: string;
  updatedAt?: string;
  verification?: string;
  facePath?: string | null;
  idPath?: string | null;
};

type VerificationResponse = { ok: boolean; items: VerificationItem[]; total: number };

type PromoResponse = {
  ok: boolean;
  counts: { total: number; pending: number; approved: number; hold: number; rejected: number };
  items: Array<{
    id: string;
    title?: string;
    username?: string;
    userId?: string;
    email?: string;
    contactEmail?: string;
    submissionType?: string;
    mediaType?: string;
    status: string;
    budgetCredits?: number;
    description?: string;
    targetDropId?: string;
    targetUrl?: string;
    ctaText?: string;
    assetPath?: string;
    mediaUrl?: string;
    thumbnailUrl?: string;
    tags?: string[] | string;
    created_at?: string;
    updated_at?: string;
  }>;
};

type DropsResponse = {
  ok: boolean;
  items: Array<{ id: string; title?: string; status: string; fileType?: string; creatorName?: string; goalAmount?: number; currentContributions?: number; contributorCount?: number; created_at?: string }>;
};

type DropDetailResponse = {
  ok: boolean;
  drop: Record<string, unknown> & { id: string; title?: string; status?: string; creatorName?: string; creatorEmail?: string; tags?: string[] };
};

type PurchasesResponse = {
  ok: boolean;
  counts: { total: number; processing: number; completed: number; failed: number };
  items: Array<{
    id: string;
    username?: string;
    userId?: string;
    paymentMethod?: string;
    status: string;
    credits?: number;
    amountPaid?: number;
    created_at?: string;
    updated_at?: string;
    stripePaymentIntentId?: string;
    stripeChargeId?: string;
    stripeCheckoutSessionId?: string;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
    txHash?: string;
    txid?: string;
    chain?: string;
    walletAddress?: string;
    [key: string]: unknown;
  }>;
};

type SubscriptionsResponse = {
  ok: boolean;
  counts: { total: number; active: number; trialing: number; incomplete: number; canceled: number };
  items: Array<{
    id: string;
    user_id?: string;
    username?: string;
    stripe_subscription_id?: string;
    stripe_customer_id?: string;
    plan_id?: string;
    plan_name?: string;
    status: string;
    current_period_start?: string;
    current_period_end?: string;
    cancel_at_period_end?: number | boolean;
    canceled_at?: string;
    trial_start?: string;
    trial_end?: string;
    created_at?: string;
    updated_at?: string;
  }>;
};

type RedeemsResponse = {
  ok: boolean;
  counts: { total: number; pending: number; processing: number; completed: number };
  items: Array<{ id: string; username?: string; userId?: string; chain?: string; status: string; credits?: number; amountUSD?: number; walletAddress?: string; created_at?: string }>;
};

type PurchaseTypeTab = 'crypto' | 'stripe';
type VerificationModalTab = 'documents' | 'profile' | 'account';
type PromoPreviewKind = 'none' | 'image' | 'audio' | 'video-embed' | 'video-file' | 'link';

function fmtDate(value?: string | number): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function formatBytes(bytes: number): string {
  return `${(Number(bytes || 0) / 1024 / 1024).toFixed(2)} MB`;
}

function formatMillisecondsToSeconds(value: unknown): string {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })}s`;
}

function formatMillisecondsToHours(value: unknown): string {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return '—';
  return `${(ms / 1000 / 60 / 60).toLocaleString(undefined, { maximumFractionDigits: 3 })}h`;
}

function statusPill(status: string): string {
  const normalized = String(status || '').toLowerCase();
  if (['approved', 'completed', 'active', 'resolved', 'succeeded'].includes(normalized)) return 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30';
  if (['rejected', 'failed', 'canceled', 'dismissed', 'expired'].includes(normalized)) return 'text-red-300 bg-red-500/10 border-red-500/30';
  return 'text-amber-200 bg-amber-500/10 border-amber-500/30';
}

function toServerAssetUrl(pathOrUrl: string | null | undefined, username?: string, fallbackName?: 'facePic_img.png' | 'idPhoto_img.png'): string {
  if (pathOrUrl && /^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (pathOrUrl && pathOrUrl.startsWith('/')) return `${SERVER_ORIGIN}${pathOrUrl}`;
  if (pathOrUrl) return `${SERVER_ORIGIN}/${pathOrUrl}`;
  if (username && fallbackName) return `${SERVER_ORIGIN}/uploads/verification/${encodeURIComponent(username)}/${fallbackName}`;
  return '';
}

function exportJsonFile(data: unknown, baseName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${baseName}-${new Date().toISOString()}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export default function AdminPortal() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [dataLoading, setDataLoading] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsCounts, setLogsCounts] = useState<{ all: number; info: number; warn: number; error: number }>({ all: 0, info: 0, warn: 0, error: 0 });
  const [logType, setLogType] = useState<LogType>('all');
  const [logSearch, setLogSearch] = useState('');
  const [logSort, setLogSort] = useState<'newest' | 'oldest'>('newest');
  const [logAutoRefresh, setLogAutoRefresh] = useState(false);

  const [dbStats, setDbStats] = useState<DbStatsResponse | null>(null);
  const [dbTables, setDbTables] = useState<DbTablesResponse['tables']>([]);
  const [dbSelectedTable, setDbSelectedTable] = useState('');
  const [dbRows, setDbRows] = useState<Array<Record<string, unknown>>>([]);
  const [dbRowsTotal, setDbRowsTotal] = useState(0);
  const [dbQuery, setDbQuery] = useState('SELECT * FROM userData LIMIT 20');
  const [dbQueryResult, setDbQueryResult] = useState<Array<Record<string, unknown>>>([]);

  const [moderation, setModeration] = useState<ModerationResponse | null>(null);
  const [notifyTarget, setNotifyTarget] = useState('');
  const [notifyTitle, setNotifyTitle] = useState('');
  const [notifyMessage, setNotifyMessage] = useState('');
  const [notifyPriority, setNotifyPriority] = useState('info');
  const [notifyCategory, setNotifyCategory] = useState('moderation');

  const [verifications, setVerifications] = useState<VerificationItem[]>([]);
  const [verificationStatus, setVerificationStatus] = useState('pending');
  const [verificationSearch, setVerificationSearch] = useState('');
  const [selectedVerification, setSelectedVerification] = useState<VerificationItem | null>(null);
  const [verificationModalTab, setVerificationModalTab] = useState<VerificationModalTab>('documents');
  const [verificationReviewNotes, setVerificationReviewNotes] = useState('');

  const [promos, setPromos] = useState<PromoResponse | null>(null);
  const [promoStatus, setPromoStatus] = useState('pending');
  const [selectedPromo, setSelectedPromo] = useState<PromoResponse['items'][number] | null>(null);

  const [drops, setDrops] = useState<DropsResponse['items']>([]);
  const [dropStatus, setDropStatus] = useState('');
  const [selectedDropId, setSelectedDropId] = useState('');
  const [selectedDropDetail, setSelectedDropDetail] = useState<DropDetailResponse['drop'] | null>(null);
  const [dropModalTab, setDropModalTab] = useState<DropModalTab>('basic');

  const [purchases, setPurchases] = useState<PurchasesResponse | null>(null);
  const [purchaseStatus, setPurchaseStatus] = useState('');
  const [purchaseTypeTab, setPurchaseTypeTab] = useState<PurchaseTypeTab>('crypto');
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [selectedPurchase, setSelectedPurchase] = useState<PurchasesResponse['items'][number] | null>(null);

  const [subscriptions, setSubscriptions] = useState<SubscriptionsResponse | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState('');
  const [subscriptionSearch, setSubscriptionSearch] = useState('');
  const [selectedSubscription, setSelectedSubscription] = useState<SubscriptionsResponse['items'][number] | null>(null);

  const [redeems, setRedeems] = useState<RedeemsResponse | null>(null);
  const [redeemStatus, setRedeemStatus] = useState('');

  const tabs = useMemo(() => ([
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'logs', label: 'Logs', icon: TerminalSquare },
    { id: 'database', label: 'Database', icon: Database },
    { id: 'moderation', label: 'Moderation', icon: UserCheck },
    { id: 'verifications', label: 'ID Verification', icon: FileCheck2 },
    { id: 'promos', label: 'Promos', icon: Megaphone },
    { id: 'drops', label: 'Drops', icon: Flame },
    { id: 'purchases', label: 'Purchases', icon: CreditCard },
    { id: 'subscriptions', label: 'Subscriptions', icon: RefreshCw },
    { id: 'redeems', label: 'Redeems', icon: HandCoins },
  ] as const), []);

  const fetchJson = async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
    const response = await fetch(`${ADMIN_BASE}${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data as { error?: string }).error || 'Request failed');
    return data as T;
  };

  const loadOverview = async () => {
    setOverview(await fetchJson<OverviewResponse>('/api/overview'));
  };

  const loadLogs = async () => {
    const data = await fetchJson<{ total: number; counts: { all: number; info: number; warn: number; error: number }; logs: LogEntry[] }>(`/api/logs?type=${encodeURIComponent(logType)}&limit=500`);
    setLogs(data.logs || []);
    setLogsCounts(data.counts || { all: 0, info: 0, warn: 0, error: 0 });
  };

  const loadDatabase = async () => {
    const [stats, tablesRes] = await Promise.all([
      fetchJson<DbStatsResponse>('/api/db/stats'),
      fetchJson<DbTablesResponse>('/api/db/tables'),
    ]);
    setDbStats(stats);
    setDbTables(tablesRes.tables || []);
  };

  const loadDatabaseTableRows = async (tableName: string) => {
    if (!tableName) return;
    const data = await fetchJson<DbRowsResponse>(`/api/db/table/${encodeURIComponent(tableName)}?limit=50&offset=0`);
    setDbRows(data.records || []);
    setDbRowsTotal(Number(data.total || 0));
  };

  const runDatabaseQuery = async () => {
    const data = await fetchJson<DbQueryResponse>('/api/db/query', {
      method: 'POST',
      body: JSON.stringify({ query: dbQuery }),
    });
    setDbQueryResult(data.results || []);
  };

  const loadModeration = async () => {
    setModeration(await fetchJson<ModerationResponse>('/api/moderation/summary'));
  };

  const loadVerifications = async () => {
    const data = await fetchJson<VerificationResponse>(`/api/review/verifications/list?status=${encodeURIComponent(verificationStatus)}`);
    setVerifications(data.items || []);
  };

  const loadPromos = async () => {
    setPromos(await fetchJson<PromoResponse>(`/api/review/promos/list?status=${encodeURIComponent(promoStatus)}`));
  };

  const loadDrops = async () => {
    const data = await fetchJson<DropsResponse>(`/api/review/drops/list?status=${encodeURIComponent(dropStatus)}&limit=100&page=1`);
    setDrops(data.items || []);
  };

  const loadDropDetail = async (dropId: string) => {
    const detail = await fetchJson<DropDetailResponse>(`/api/review/drop/${encodeURIComponent(dropId)}/detail`);
    setSelectedDropDetail(detail.drop || null);
  };

  const loadPurchases = async () => {
    setPurchases(await fetchJson<PurchasesResponse>(`/api/review/purchases/list?status=${encodeURIComponent(purchaseStatus)}`));
  };

  const loadSubscriptions = async () => {
    setSubscriptions(await fetchJson<SubscriptionsResponse>(`/api/review/subscriptions/list?status=${encodeURIComponent(subscriptionStatus)}`));
  };

  const loadRedeems = async () => {
    setRedeems(await fetchJson<RedeemsResponse>(`/api/review/redeems/list?status=${encodeURIComponent(redeemStatus)}`));
  };

  const refreshActiveData = async () => {
    setDataLoading(true);
    setError('');
    try {
      if (activeTab === 'overview') await loadOverview();
      if (activeTab === 'logs') await loadLogs();
      if (activeTab === 'database') await loadDatabase();
      if (activeTab === 'moderation') await loadModeration();
      if (activeTab === 'verifications') await loadVerifications();
      if (activeTab === 'promos') await loadPromos();
      if (activeTab === 'drops') await loadDrops();
      if (activeTab === 'purchases') await loadPurchases();
      if (activeTab === 'subscriptions') await loadSubscriptions();
      if (activeTab === 'redeems') await loadRedeems();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data');
    } finally {
      setDataLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const checkSession = async () => {
      setCheckingSession(true);
      try {
        await fetchJson('/api/overview');
        if (!cancelled) setAuthenticated(true);
      } catch {
        if (!cancelled) setAuthenticated(false);
      } finally {
        if (!cancelled) setCheckingSession(false);
      }
    };
    void checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void refreshActiveData();
  }, [authenticated, activeTab, logType, verificationStatus, promoStatus, dropStatus, purchaseStatus, subscriptionStatus, redeemStatus]);

  useEffect(() => {
    if (!logAutoRefresh || activeTab !== 'logs' || !authenticated) return;
    const interval = window.setInterval(() => {
      void loadLogs().catch(() => {});
    }, 5000);
    return () => window.clearInterval(interval);
  }, [logAutoRefresh, activeTab, authenticated, logType]);

  useEffect(() => {
    if (!dbSelectedTable || activeTab !== 'database') return;
    void loadDatabaseTableRows(dbSelectedTable).catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load table rows');
    });
  }, [dbSelectedTable, activeTab]);

  useEffect(() => {
    if (!selectedDropId) {
      setSelectedDropDetail(null);
      setDropModalTab('basic');
      return;
    }
    void loadDropDetail(selectedDropId).catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load drop detail');
    });
  }, [selectedDropId]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim()) return;
    setError('');
    setLoading(true);
    try {
      await fetchJson<{ ok: boolean }>('/api/login', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      setAuthenticated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetchJson('/api/logout', { method: 'POST' });
    } catch {
      // Ignore logout errors and reset local state anyway.
    }
    setAuthenticated(false);
    setActiveTab('overview');
  };

  const runAction = async (path: string, body?: unknown) => {
    try {
      await fetchJson(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      await refreshActiveData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const sendAdminNotification = async () => {
    if (!notifyTarget.trim() || !notifyTitle.trim() || !notifyMessage.trim()) {
      setError('Notification target, title, and message are required.');
      return;
    }
    try {
      await fetchJson('/api/moderation/notifications', {
        method: 'POST',
        body: JSON.stringify({
          target: notifyTarget,
          title: notifyTitle,
          message: notifyMessage,
          priority: notifyPriority,
          category: notifyCategory,
        }),
      });
      setNotifyTitle('');
      setNotifyMessage('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send admin notification');
    }
  };

  const filteredLogs = useMemo(() => {
    const search = logSearch.trim().toLowerCase();
    const list = logs.filter((entry) => {
      if (!search) return true;
      return String(entry.message || '').toLowerCase().includes(search);
    });

    return [...list].sort((a, b) => {
      const at = new Date(a.timestamp).getTime();
      const bt = new Date(b.timestamp).getTime();
      return logSort === 'newest' ? bt - at : at - bt;
    });
  }, [logs, logSearch, logSort]);

  const { cryptoPurchases, stripePurchases } = useMemo(() => {
    const items = purchases?.items || [];
    const cryptoMethods = new Set(['btc', 'eth', 'ltc', 'sol', 'crypto', 'usdt', 'usdc']);
    const isStripeLike = (method: string) => {
      const normalized = method.toLowerCase();
      return normalized.includes('stripe') || normalized.includes('card') || normalized.includes('visa') || normalized.includes('mastercard') || normalized.includes('amex') || normalized.includes('checkout');
    };

    const crypto = items.filter((item) => cryptoMethods.has(String(item.paymentMethod || '').toLowerCase()));
    const stripe = items.filter((item) => {
      const method = String(item.paymentMethod || '').toLowerCase();
      return isStripeLike(method) || (!cryptoMethods.has(method) && method !== '');
    });

    return {
      cryptoPurchases: crypto,
      stripePurchases: stripe,
    };
  }, [purchases]);

  const filteredCryptoPurchases = useMemo(() => {
    const q = purchaseSearch.trim().toLowerCase();
    if (!q) return cryptoPurchases;
    return cryptoPurchases.filter((item) => {
      const haystack = [
        item.id,
        item.username,
        item.userId,
        item.paymentMethod,
        item.status,
      ].map((v) => String(v || '').toLowerCase()).join(' ');
      return haystack.includes(q);
    });
  }, [cryptoPurchases, purchaseSearch]);

  const filteredStripePurchases = useMemo(() => {
    const q = purchaseSearch.trim().toLowerCase();
    if (!q) return stripePurchases;
    return stripePurchases.filter((item) => {
      const haystack = [
        item.id,
        item.username,
        item.userId,
        item.paymentMethod,
        item.status,
      ].map((v) => String(v || '').toLowerCase()).join(' ');
      return haystack.includes(q);
    });
  }, [stripePurchases, purchaseSearch]);

  const filteredSubscriptions = useMemo(() => {
    const q = subscriptionSearch.trim().toLowerCase();
    const items = subscriptions?.items || [];
    if (!q) return items;
    return items.filter((item) => {
      const haystack = [
        item.stripe_subscription_id,
        item.username,
        item.user_id,
        item.plan_name,
        item.plan_id,
        item.status,
        item.stripe_customer_id,
      ].map((v) => String(v || '').toLowerCase()).join(' ');
      return haystack.includes(q);
    });
  }, [subscriptions, subscriptionSearch]);

  const filteredVerifications = useMemo(() => {
    const query = verificationSearch.trim().toLowerCase();
    if (!query) return verifications;

    return verifications.filter((item) => {
      const fullName = `${String(item.firstName || '')} ${String(item.lastName || '')}`.trim();
      const haystack = [
        item.id,
        item.username,
        item.email,
        fullName,
        item.phoneNumber,
        item.verificationDocsStatus,
      ].map((value) => String(value || '').toLowerCase()).join(' ');
      return haystack.includes(query);
    });
  }, [verifications, verificationSearch]);

  useEffect(() => {
    if (!selectedVerification) {
      setVerificationReviewNotes('');
      setVerificationModalTab('documents');
      return;
    }
    setVerificationReviewNotes(selectedVerification.verificationDocsNotes || '');
    setVerificationModalTab('documents');
  }, [selectedVerification]);

  const getDropValue = (keys: string[]): unknown => {
    if (!selectedDropDetail) return null;
    for (const key of keys) {
      const value = selectedDropDetail[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  };

  const getDropNumber = (keys: string[]): number => Number(getDropValue(keys) || 0);
  const getDropString = (keys: string[]): string => {
    const value = getDropValue(keys);
    return value === null ? '—' : String(value);
  };

  const getPromoValue = (promo: PromoResponse['items'][number], keys: string[]): unknown => {
    for (const key of keys) {
      const value = (promo as Record<string, unknown>)[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  };

  const getPromoString = (promo: PromoResponse['items'][number], keys: string[]): string => {
    const value = getPromoValue(promo, keys);
    return value === null ? '—' : String(value);
  };

  const getPromoTags = (promo: PromoResponse['items'][number]): string[] => {
    const raw = getPromoValue(promo, ['tags']);
    if (Array.isArray(raw)) return raw.map((t) => String(t)).filter(Boolean);
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map((t) => String(t)).filter(Boolean);
      } catch {
        return raw.split(',').map((t) => t.trim()).filter(Boolean);
      }
    }
    return [];
  };

  const getPromoMediaSource = (promo: PromoResponse['items'][number]): string => {
    const mediaType = String(getPromoValue(promo, ['mediaType']) || '').toLowerCase();
    const keys = mediaType.includes('image')
      ? ['thumbnailUrl', 'assetPath', 'mediaUrl']
      : ['mediaUrl', 'assetPath', 'thumbnailUrl'];
    const value = getPromoValue(promo, keys);
    if (value === null) return '';
    return String(value);
  };

  const normalizePromoMediaUrl = (url: string): string => {
    const value = String(url || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return `https:${value}`;
    const normalizedPath = value.startsWith('/') ? value : `/${value}`;
    const primary = PROMO_MEDIA_ORIGIN || PROMO_MEDIA_DEV_ORIGIN;
    return `${primary}${normalizedPath}`;
  };

  const getYouTubeEmbedUrl = (url: string): string => {
    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes('youtu.be')) {
        const id = parsed.pathname.replace('/', '');
        return id ? `https://www.youtube.com/embed/${id}` : '';
      }
      if (parsed.hostname.includes('youtube.com')) {
        const id = parsed.searchParams.get('v') || '';
        if (id) return `https://www.youtube.com/embed/${id}`;
        const parts = parsed.pathname.split('/').filter(Boolean);
        const embedIndex = parts.findIndex((part) => part === 'embed' || part === 'shorts');
        if (embedIndex >= 0 && parts[embedIndex + 1]) return `https://www.youtube.com/embed/${parts[embedIndex + 1]}`;
      }
      return '';
    } catch {
      return '';
    }
  };

  const getVimeoEmbedUrl = (url: string): string => {
    try {
      const parsed = new URL(url);
      if (!parsed.hostname.includes('vimeo.com')) return '';
      const id = parsed.pathname.split('/').filter(Boolean).find((segment) => /^\d+$/.test(segment));
      return id ? `https://player.vimeo.com/video/${id}` : '';
    } catch {
      return '';
    }
  };

  const getPromoPreview = (promo: PromoResponse['items'][number]): { kind: PromoPreviewKind; src: string } => {
    const rawSource = getPromoMediaSource(promo);
    if (!rawSource) return { kind: 'none', src: '' };

    const normalizedSource = normalizePromoMediaUrl(rawSource);
    const mediaType = String(getPromoValue(promo, ['mediaType']) || '').toLowerCase();
    const lowerSrc = normalizedSource.toLowerCase();

    const ytEmbed = getYouTubeEmbedUrl(normalizedSource);
    if (ytEmbed) return { kind: 'video-embed', src: ytEmbed };

    const vimeoEmbed = getVimeoEmbedUrl(normalizedSource);
    if (vimeoEmbed) return { kind: 'video-embed', src: vimeoEmbed };

    if (mediaType.includes('audio') || /\.(mp3|wav|ogg|m4a|aac|flac|webm)(\?|#|$)/i.test(lowerSrc)) {
      return { kind: 'audio', src: normalizedSource };
    }

    if (mediaType.includes('video') || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(lowerSrc)) {
      return { kind: 'video-file', src: normalizedSource };
    }

    if (mediaType.includes('image') || /\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i.test(lowerSrc)) {
      return { kind: 'image', src: normalizedSource };
    }

    return { kind: 'link', src: normalizedSource };
  };

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#0f1117] flex items-center justify-center">
        <div className="flex items-center gap-3 text-[#8b90a5]">
          <RefreshCw className="w-5 h-5 animate-spin" />
          Checking admin session...
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#0f1117] flex items-center justify-center p-4">
        <form onSubmit={handleSubmit} className="bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-8 max-w-sm w-full space-y-4">
          <div className="text-center">
            <Shield className="w-8 h-8 text-[#6c63ff] mx-auto mb-2" />
            <p className="text-xs text-[#8b90a5]">Frontend Admin Console</p>
          </div>

          {error && <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm rounded-lg px-3 py-2">{error}</div>}

          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Admin password"
            autoFocus
            className="w-full bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#6c63ff]"
          />

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-[#6c63ff] text-white font-semibold text-sm hover:bg-[#5a52e0] transition-colors disabled:opacity-50"
          >
            {loading ? 'Authenticating...' : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f1117] text-[#e1e4ed]">
      <header className="sticky top-0 z-20 bg-[#1a1d27]/95 border-b border-[#2e3348] backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#6c63ff]" />
            <h1 className="text-sm font-semibold tracking-wide">Admin Console</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshActiveData()}
              disabled={dataLoading}
              className="px-3 py-2 rounded-lg bg-[#242837] text-[#e1e4ed] text-xs font-semibold hover:bg-[#2e3348] transition-colors disabled:opacity-50 inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-3 py-2 rounded-lg bg-red-500/20 text-red-300 text-xs font-semibold hover:bg-red-500/30 transition-colors"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1 ${activeTab === tab.id ? 'bg-[#6c63ff] text-white' : 'bg-[#1a1d27] text-[#8b90a5] hover:text-[#e1e4ed]'}`}
              >
                <Icon className="w-4 h-4" /> {tab.label}
              </button>
            );
          })}
        </div>

        {error && <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm rounded-xl px-3 py-2">{error}</div>}

        {activeTab === 'overview' && overview && (
          <div className="space-y-4">
            <div className="grid md:grid-cols-4 gap-3">
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Uptime</p><p className="text-lg font-bold">{overview.uptime.pretty}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Requests</p><p className="text-lg font-bold">{overview.analytics.totalRequests.toLocaleString()}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Visitors</p><p className="text-lg font-bold">{overview.analytics.visitors}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">DB</p><p className={`text-lg font-bold ${overview.db.status === 'connected' ? 'text-emerald-400' : 'text-amber-300'}`}>{overview.db.message}</p></div>
            </div>
            <div className="grid lg:grid-cols-2 gap-4">
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">Memory</h3>
                <div className="text-sm text-[#c0c4d4] space-y-1">
                  <div>Heap Used: {formatBytes(overview.memory.heapUsed)}</div>
                  <div>Heap Total: {formatBytes(overview.memory.heapTotal)}</div>
                  <div>RSS: {formatBytes(overview.memory.rss)}</div>
                  <div>External: {formatBytes(overview.memory.external)}</div>
                </div>
              </div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">Environment</h3>
                <div className="text-sm text-[#c0c4d4] space-y-1">
                  <div>Node: {overview.process.node}</div>
                  <div>Env: {overview.process.env}</div>
                  <div>Platform: {overview.process.platform} {overview.process.arch}</div>
                  <div>PID: {overview.process.pid}</div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
            <div className="grid md:grid-cols-4 gap-3 mb-4">
              <div className="bg-[#242837] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">All</p><p className="text-lg font-bold">{logsCounts.all}</p></div>
              <div className="bg-[#242837] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Info</p><p className="text-lg font-bold text-emerald-300">{logsCounts.info}</p></div>
              <div className="bg-[#242837] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Warn</p><p className="text-lg font-bold text-amber-300">{logsCounts.warn}</p></div>
              <div className="bg-[#242837] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Error</p><p className="text-lg font-bold text-red-300">{logsCounts.error}</p></div>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-3">
              <select value={logType} onChange={(event) => setLogType(event.target.value as LogType)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="all">All Types</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
              <input
                value={logSearch}
                onChange={(event) => setLogSearch(event.target.value)}
                placeholder="Search logs..."
                className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm min-w-[220px]"
              />
              <select value={logSort} onChange={(event) => setLogSort(event.target.value as 'newest' | 'oldest')} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
              </select>
              <label className="inline-flex items-center gap-1 text-xs text-[#c0c4d4] px-2">
                <input type="checkbox" checked={logAutoRefresh} onChange={(event) => setLogAutoRefresh(event.target.checked)} />
                Auto-refresh 5s
              </label>
              <button type="button" onClick={() => void runAction('/api/logs/clear')} className="px-3 py-2 rounded-lg bg-red-500/20 text-red-300 text-xs font-semibold">Clear</button>
              <button type="button" onClick={() => exportJsonFile({ logs: filteredLogs, counts: logsCounts }, 'admin-logs')} className="px-3 py-2 rounded-lg bg-[#242837] text-xs font-semibold">Export</button>
            </div>

            <div className="space-y-2 max-h-[60vh] overflow-auto">
              {filteredLogs.length === 0 && <p className="text-sm text-[#8b90a5]">No matching logs.</p>}
              {filteredLogs.map((entry, idx) => (
                <div key={`${entry.timestamp}-${idx}`} className="bg-[#242837] border border-[#2e3348] rounded-lg p-3 text-xs font-mono">
                  <div className="text-[#8b90a5] mb-1">{fmtDate(entry.timestamp)} • {String(entry.type || '').toUpperCase()}</div>
                  <div className="text-[#e1e4ed] whitespace-pre-wrap break-words">{entry.message}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'moderation' && moderation && (
          <div className="space-y-4">
            <div className="grid md:grid-cols-3 gap-3">
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Open Reports</p><p className="text-lg font-bold">{moderation.counts.unresolvedReports}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Feedback</p><p className="text-lg font-bold">{moderation.counts.feedback}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Banned Users</p><p className="text-lg font-bold">{moderation.counts.bannedUsers}</p></div>
            </div>

            <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-semibold">Send Admin Notification</h3>
              <div className="grid md:grid-cols-2 gap-2">
                <input value={notifyTarget} onChange={(event) => setNotifyTarget(event.target.value)} placeholder="Target user id or username" className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm" />
                <input value={notifyTitle} onChange={(event) => setNotifyTitle(event.target.value)} placeholder="Title" className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm" />
                <select value={notifyPriority} onChange={(event) => setNotifyPriority(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                  <option value="info">Info</option>
                  <option value="success">Success</option>
                  <option value="warning">Warning</option>
                  <option value="error">Error</option>
                </select>
                <select value={notifyCategory} onChange={(event) => setNotifyCategory(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                  <option value="moderation">Moderation</option>
                  <option value="account">Account</option>
                  <option value="system">System</option>
                </select>
              </div>
              <textarea value={notifyMessage} onChange={(event) => setNotifyMessage(event.target.value)} rows={3} placeholder="Message" className="w-full bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm" />
              <button type="button" onClick={() => void sendAdminNotification()} className="px-3 py-2 rounded-lg bg-[#6c63ff] text-white text-xs font-semibold">Send Notification</button>
            </div>

            <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[50vh]">
              <h3 className="text-sm font-semibold mb-2">Reports</h3>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[#8b90a5]"><th>ID</th><th>Reporter</th><th>Target</th><th>Type</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {moderation.reports.map((report) => (
                    <tr key={report.id} className="border-t border-[#2e3348]">
                      <td className="py-2">#{report.id}</td>
                      <td className="py-2">{report.reporterUsername || report.reporterId || 'Unknown'}</td>
                      <td className="py-2">{report.targetType}:{report.targetUsername || report.targetId}</td>
                      <td className="py-2">{report.type}</td>
                      <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(report.status)}`}>{report.status}</span></td>
                      <td className="py-2">
                        <div className="flex gap-2 flex-wrap">
                          <button className="px-2 py-1 rounded bg-[#242837] text-xs" onClick={() => void runAction(`/api/moderation/report/${report.id}/status`, { status: 'reviewed', moderatorNote: report.moderatorNote || '' })}>Review</button>
                          <button className="px-2 py-1 rounded bg-emerald-700/40 text-xs" onClick={() => void runAction(`/api/moderation/report/${report.id}/status`, { status: 'resolved', moderatorNote: report.moderatorNote || '' })}>Resolve</button>
                          <button className="px-2 py-1 rounded bg-red-700/40 text-xs" onClick={() => void runAction(`/api/moderation/report/${report.id}/status`, { status: 'dismissed', moderatorNote: report.moderatorNote || '' })}>Dismiss</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'verifications' && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={verificationStatus} onChange={(event) => setVerificationStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="resubmission_requested">Needs Re-upload</option>
                <option value="rejected">Rejected</option>
                <option value="all">All</option>
              </select>
              <input
                value={verificationSearch}
                onChange={(event) => setVerificationSearch(event.target.value)}
                placeholder="Search by name, username, email, ID..."
                className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm min-w-[280px]"
              />
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>User</th><th>Status</th><th>Email</th><th>Created</th></tr></thead>
              <tbody>
                {filteredVerifications.map((item) => (
                  <tr
                    key={item.id}
                    className="border-t border-[#2e3348] cursor-pointer hover:bg-[#242837]"
                    onClick={() => setSelectedVerification(item)}
                  >
                    <td className="py-2">{item.username || item.id}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.verificationDocsStatus)}`}>{item.verificationDocsStatus}</span></td>
                    <td className="py-2">{item.email || '—'}</td>
                    <td className="py-2">{fmtDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'drops' && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={dropStatus} onChange={(event) => setDropStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="dropped">Dropped</option>
                <option value="expired">Expired</option>
                <option value="removed">Removed</option>
              </select>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>Title</th><th>Creator</th><th>Status</th><th>Progress</th></tr></thead>
              <tbody>
                {drops.map((item) => {
                  const pct = Number(item.goalAmount || 0) > 0 ? Math.round((Number(item.currentContributions || 0) / Number(item.goalAmount || 1)) * 100) : 0;
                  return (
                    <tr key={item.id} className="border-t border-[#2e3348] cursor-pointer hover:bg-[#242837]" onClick={() => setSelectedDropId(item.id)}>
                      <td className="py-2">{item.title || 'Untitled'}</td>
                      <td className="py-2">{item.creatorName || '—'}</td>
                      <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.status)}`}>{item.status}</span></td>
                      <td className="py-2">{Number(item.currentContributions || 0).toLocaleString()} / {Number(item.goalAmount || 0).toLocaleString()} ({pct}%)</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'database' && (
          <div className="space-y-4">
            <div className="grid md:grid-cols-3 gap-3">
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Database</p><p className="text-lg font-bold">{dbStats?.databaseName || 'Unknown'}</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Size</p><p className="text-lg font-bold">{Number(dbStats?.databaseSize || 0).toFixed(2)} MB</p></div>
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4"><p className="text-xs text-[#8b90a5]">Connections</p><p className="text-lg font-bold">{Number(dbStats?.activeConnections || 0)}</p></div>
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">Tables</h3>
                <div className="max-h-[50vh] overflow-auto space-y-1">
                  {dbTables.map((table) => (
                    <button
                      key={table.name}
                      type="button"
                      onClick={() => setDbSelectedTable(table.name)}
                      className={`w-full text-left px-3 py-2 rounded ${dbSelectedTable === table.name ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}
                    >
                      <div className="text-xs font-mono">{table.name}</div>
                      <div className="text-[11px] opacity-80">{Number(table.rows || 0).toLocaleString()} rows • {table.size}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
                <h3 className="text-sm font-semibold mb-2">Rows {dbSelectedTable ? `(${dbSelectedTable})` : ''}</h3>
                <p className="text-xs text-[#8b90a5] mb-2">Total records: {dbRowsTotal.toLocaleString()}</p>
                <div className="max-h-[50vh] overflow-auto">
                  {dbRows.length === 0 && <p className="text-sm text-[#8b90a5]">Pick a table to preview rows.</p>}
                  {dbRows.length > 0 && (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[#8b90a5]">
                          {Object.keys(dbRows[0]).map((col) => <th key={col} className="pb-1 pr-2">{col}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {dbRows.map((row, idx) => (
                          <tr key={idx} className="border-t border-[#2e3348]">
                            {Object.keys(row).map((col) => <td key={`${idx}-${col}`} className="py-1 pr-2 whitespace-nowrap max-w-[220px] overflow-hidden text-ellipsis">{String(row[col] ?? 'NULL')}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4">
              <h3 className="text-sm font-semibold mb-2">SQL Query (Read-only)</h3>
              <textarea value={dbQuery} onChange={(event) => setDbQuery(event.target.value)} rows={3} className="w-full bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm font-mono" />
              <div className="mt-2">
                <button type="button" onClick={() => void runDatabaseQuery()} className="px-3 py-2 rounded-lg bg-[#6c63ff] text-white text-xs font-semibold">Run Query</button>
              </div>
              <div className="mt-3 max-h-[40vh] overflow-auto">
                {dbQueryResult.length > 0 && (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[#8b90a5]">
                        {Object.keys(dbQueryResult[0]).map((col) => <th key={col} className="pb-1 pr-2">{col}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {dbQueryResult.map((row, idx) => (
                        <tr key={idx} className="border-t border-[#2e3348]">
                          {Object.keys(row).map((col) => <td key={`${idx}-${col}`} className="py-1 pr-2 whitespace-nowrap max-w-[220px] overflow-hidden text-ellipsis">{String(row[col] ?? 'NULL')}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'promos' && promos && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={promoStatus} onChange={(event) => setPromoStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="hold">Hold</option>
                <option value="rejected">Rejected</option>
                <option value="all">All</option>
              </select>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>Title</th><th>User</th><th>Media</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {promos.items.map((item) => (
                  <tr key={item.id} className="border-t border-[#2e3348] cursor-pointer hover:bg-[#242837]" onClick={() => setSelectedPromo(item)}>
                    <td className="py-2">{item.title || 'Untitled'}</td>
                    <td className="py-2">{item.username || '—'}</td>
                    <td className="py-2">{item.mediaType || '—'}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.status)}`}>{item.status}</span></td>
                    <td className="py-2">
                      <div className="flex gap-2" onClick={(event) => event.stopPropagation()}>
                        <button className="px-2 py-1 rounded bg-emerald-700/40 text-xs" onClick={() => void runAction(`/api/review/promos/${encodeURIComponent(item.id)}/approve`, { adminNotes: '' })}>Approve</button>
                        <button className="px-2 py-1 rounded bg-amber-700/40 text-xs" onClick={() => void runAction(`/api/review/promos/${encodeURIComponent(item.id)}/hold`, { adminNotes: '' })}>Hold</button>
                        <button className="px-2 py-1 rounded bg-red-700/40 text-xs" onClick={() => void runAction(`/api/review/promos/${encodeURIComponent(item.id)}/reject`, { adminNotes: '' })}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'purchases' && purchases && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={purchaseStatus} onChange={(event) => setPurchaseStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="">All</option>
                <option value="processing">Processing</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
              </select>
              <input
                value={purchaseSearch}
                onChange={(event) => setPurchaseSearch(event.target.value)}
                placeholder="Search ID, user, method, status..."
                className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm min-w-[260px]"
              />
            </div>
            <div className="grid md:grid-cols-2 gap-4 mb-4">
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3">
                <p className="text-xs text-[#8b90a5]">Crypto Purchases</p>
                <p className="text-xl font-semibold">{cryptoPurchases.length}</p>
              </div>
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3">
                <p className="text-xs text-[#8b90a5]">Stripe Purchases</p>
                <p className="text-xl font-semibold">{stripePurchases.length}</p>
              </div>
            </div>

            <div className="inline-flex rounded-lg border border-[#2e3348] bg-[#151822] p-1 mb-3">
              <button
                className={`px-3 py-1.5 rounded-md text-sm ${purchaseTypeTab === 'crypto' ? 'bg-[#2f6df6] text-white' : 'text-[#a0a6bc]'}`}
                onClick={() => setPurchaseTypeTab('crypto')}
              >
                Crypto
              </button>
              <button
                className={`px-3 py-1.5 rounded-md text-sm ${purchaseTypeTab === 'stripe' ? 'bg-[#2f6df6] text-white' : 'text-[#a0a6bc]'}`}
                onClick={() => setPurchaseTypeTab('stripe')}
              >
                Stripe
              </button>
            </div>

            <h3 className="text-sm font-semibold text-[#8b90a5] mb-2">{purchaseTypeTab === 'crypto' ? 'Crypto' : 'Stripe'}</h3>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>ID</th><th>User</th><th>Method</th><th>Credits</th><th>USD</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {purchaseTypeTab === 'crypto' && filteredCryptoPurchases.length === 0 && (
                  <tr className="border-t border-[#2e3348]"><td className="py-3 text-[#8b90a5]" colSpan={7}>No crypto purchases found.</td></tr>
                )}
                {purchaseTypeTab === 'stripe' && filteredStripePurchases.length === 0 && (
                  <tr className="border-t border-[#2e3348]"><td className="py-3 text-[#8b90a5]" colSpan={7}>No Stripe purchases found.</td></tr>
                )}
                {(purchaseTypeTab === 'crypto' ? filteredCryptoPurchases : filteredStripePurchases).map((item) => (
                  <tr key={`crypto-${item.id}`} className="border-t border-[#2e3348] cursor-pointer hover:bg-[#242837]" onClick={() => setSelectedPurchase(item)}>
                    <td className="py-2 font-mono text-xs">{item.id}</td>
                    <td className="py-2">{item.username || item.userId || '—'}</td>
                    <td className="py-2">{String(item.paymentMethod || '').toUpperCase()}</td>
                    <td className="py-2">{Number(item.credits || 0).toLocaleString()}</td>
                    <td className="py-2">${Number(item.amountPaid || 0).toFixed(2)}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.status)}`}>{item.status}</span></td>
                    <td className="py-2">
                      <div className="flex gap-2" onClick={(event) => event.stopPropagation()}>
                        <button className="px-2 py-1 rounded bg-emerald-700/40 text-xs" onClick={() => void runAction(`/api/review/purchases/${encodeURIComponent(item.id)}/approve`)}>Approve</button>
                        <button className="px-2 py-1 rounded bg-amber-700/40 text-xs" onClick={() => void runAction(`/api/review/purchases/${encodeURIComponent(item.id)}/processing`)}>Hold</button>
                        <button className="px-2 py-1 rounded bg-red-700/40 text-xs" onClick={() => void runAction(`/api/review/purchases/${encodeURIComponent(item.id)}/reject`)}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'subscriptions' && subscriptions && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={subscriptionStatus} onChange={(event) => setSubscriptionStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="">All</option>
                <option value="active">Active</option>
                <option value="trialing">Trialing</option>
                <option value="incomplete">Incomplete</option>
                <option value="canceled">Canceled</option>
              </select>
              <input
                value={subscriptionSearch}
                onChange={(event) => setSubscriptionSearch(event.target.value)}
                placeholder="Search subscription, user, plan, status..."
                className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm min-w-[280px]"
              />
            </div>
            <div className="grid md:grid-cols-4 gap-3 mb-4">
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Total</p><p className="text-lg font-semibold">{subscriptions.counts.total}</p></div>
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Active</p><p className="text-lg font-semibold">{subscriptions.counts.active}</p></div>
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Trialing</p><p className="text-lg font-semibold">{subscriptions.counts.trialing}</p></div>
              <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3"><p className="text-xs text-[#8b90a5]">Canceled</p><p className="text-lg font-semibold">{subscriptions.counts.canceled}</p></div>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>Subscription</th><th>User</th><th>Plan</th><th>Status</th><th>Period End</th><th>Actions</th></tr></thead>
              <tbody>
                {filteredSubscriptions.map((item) => (
                  <tr key={item.stripe_subscription_id || item.id} className="border-t border-[#2e3348] cursor-pointer hover:bg-[#242837]" onClick={() => setSelectedSubscription(item)}>
                    <td className="py-2 font-mono text-xs">{item.stripe_subscription_id || '—'}</td>
                    <td className="py-2">{item.username || item.user_id || '—'}</td>
                    <td className="py-2">{item.plan_name || item.plan_id || '—'}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.status)}`}>{item.status}</span></td>
                    <td className="py-2">{fmtDate(item.current_period_end || item.updated_at)}</td>
                    <td className="py-2">
                      <div className="flex gap-2" onClick={(event) => event.stopPropagation()}>
                        <button className="px-2 py-1 rounded bg-emerald-700/40 text-xs" onClick={() => void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(item.stripe_subscription_id || ''))}/approve`)}>Approve</button>
                        <button className="px-2 py-1 rounded bg-amber-700/40 text-xs" onClick={() => void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(item.stripe_subscription_id || ''))}/processing`)}>Hold</button>
                        <button className="px-2 py-1 rounded bg-red-700/40 text-xs" onClick={() => void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(item.stripe_subscription_id || ''))}/reject`)}>Cancel</button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredSubscriptions.length === 0 && (
                  <tr className="border-t border-[#2e3348]"><td className="py-3 text-[#8b90a5]" colSpan={6}>No subscriptions found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'redeems' && redeems && (
          <div className="bg-[#1a1d27] border border-[#2e3348] rounded-xl p-4 overflow-auto max-h-[80vh]">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm text-[#8b90a5]">Status:</span>
              <select value={redeemStatus} onChange={(event) => setRedeemStatus(event.target.value)} className="bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm">
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="processing">Processing</option>
                <option value="completed">Completed</option>
              </select>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[#8b90a5]"><th>ID</th><th>User</th><th>Chain</th><th>Credits</th><th>USD</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {redeems.items.map((item) => (
                  <tr key={item.id} className="border-t border-[#2e3348]">
                    <td className="py-2 font-mono text-xs">{item.id}</td>
                    <td className="py-2">{item.username || item.userId || '—'}</td>
                    <td className="py-2">{String(item.chain || '').toUpperCase()}</td>
                    <td className="py-2">{Number(item.credits || 0).toLocaleString()}</td>
                    <td className="py-2">${Number(item.amountUSD || 0).toFixed(2)}</td>
                    <td className="py-2"><span className={`text-xs px-2 py-1 rounded-full border ${statusPill(item.status)}`}>{item.status}</span></td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <button className="px-2 py-1 rounded bg-amber-700/40 text-xs" onClick={() => void runAction(`/api/review/redeem/${encodeURIComponent(item.id)}/processing`)}>Processing</button>
                        <button className="px-2 py-1 rounded bg-emerald-700/40 text-xs" onClick={() => void runAction(`/api/review/redeem/${encodeURIComponent(item.id)}/complete`)}>Paid</button>
                        <button className="px-2 py-1 rounded bg-red-700/40 text-xs" onClick={() => void runAction(`/api/review/redeem/${encodeURIComponent(item.id)}/reject`)}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {selectedVerification && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setSelectedVerification(null)}>
          <div className="w-full max-w-5xl bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Verification Review: {selectedVerification.username || selectedVerification.id}</h3>
              <button onClick={() => setSelectedVerification(null)} className="p-2 rounded-lg bg-[#242837]"><X className="w-4 h-4" /></button>
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              <button onClick={() => setVerificationModalTab('documents')} className={`px-2.5 py-1.5 rounded text-xs ${verificationModalTab === 'documents' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Documents</button>
              <button onClick={() => setVerificationModalTab('profile')} className={`px-2.5 py-1.5 rounded text-xs ${verificationModalTab === 'profile' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Profile Data</button>
              <button onClick={() => setVerificationModalTab('account')} className={`px-2.5 py-1.5 rounded text-xs ${verificationModalTab === 'account' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Account</button>
            </div>

            {verificationModalTab === 'documents' && (
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-[#8b90a5] mb-1">Face Photo</p>
                  <img
                    src={toServerAssetUrl(selectedVerification.facePath, selectedVerification.username, 'facePic_img.png')}
                    alt="Face verification"
                    className="w-full max-h-[420px] object-contain rounded-lg border border-[#2e3348] bg-black"
                  />
                </div>
                <div>
                  <p className="text-xs text-[#8b90a5] mb-1">ID Photo</p>
                  <img
                    src={toServerAssetUrl(selectedVerification.idPath, selectedVerification.username, 'idPhoto_img.png')}
                    alt="ID verification"
                    className="w-full max-h-[420px] object-contain rounded-lg border border-[#2e3348] bg-black"
                  />
                </div>
              </div>
            )}

            {verificationModalTab === 'profile' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Name:</span> {[selectedVerification.firstName, selectedVerification.lastName].filter(Boolean).join(' ') || '—'}</p>
                  <p><span className="text-[#8b90a5]">Username:</span> {selectedVerification.username || '—'}</p>
                  <p><span className="text-[#8b90a5]">Email:</span> {selectedVerification.email || '—'}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Phone:</span> {selectedVerification.phoneNumber || '—'}</p>
                  <p><span className="text-[#8b90a5]">ETD:</span> {selectedVerification.birthDate || '—'}</p>
                  <p><span className="text-[#8b90a5]">Docs Status:</span> <span className={`text-xs px-2 py-1 rounded-full border ${statusPill(selectedVerification.verificationDocsStatus)}`}>{selectedVerification.verificationDocsStatus}</span></p>
                </div>
              </div>
            )}

            {verificationModalTab === 'account' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">ID:</span> {selectedVerification.id || '—'}</p>
                  <p><span className="text-[#8b90a5]">Joined:</span> {fmtDate(selectedVerification.createdAt)}</p>
                  <p><span className="text-[#8b90a5]">Updated:</span> {fmtDate(selectedVerification.updatedAt)}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Credits:</span> {Number(selectedVerification.credits || 0).toLocaleString()}</p>
                  <p><span className="text-[#8b90a5]">Account Plan:</span> {selectedVerification.accountType || '—'}</p>
                  <p><span className="text-[#8b90a5]">Verification:</span> {selectedVerification.verification || '—'}</p>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <p className="text-xs text-[#8b90a5]">Mod Notes</p>
              <textarea
                value={verificationReviewNotes}
                onChange={(event) => setVerificationReviewNotes(event.target.value)}
                rows={3}
                placeholder="Add reviewer notes for approval/rejection..."
                className="w-full bg-[#242837] border border-[#2e3348] rounded-lg px-3 py-2 text-sm"
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button className="px-3 py-2 rounded bg-emerald-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/verification/${encodeURIComponent(selectedVerification.id)}/approve`, { notes: verificationReviewNotes });
                setSelectedVerification(null);
              }}>Approve</button>
              <button className="px-3 py-2 rounded bg-amber-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/verification/${encodeURIComponent(selectedVerification.id)}/resubmit`, { notes: verificationReviewNotes });
                setSelectedVerification(null);
              }}>Request Re-upload</button>
              <button className="px-3 py-2 rounded bg-red-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/verification/${encodeURIComponent(selectedVerification.id)}/reject`, { notes: verificationReviewNotes });
                setSelectedVerification(null);
              }}>Reject</button>
            </div>
          </div>
        </div>
      )}

      {selectedPromo && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setSelectedPromo(null)}>
          <div className="w-full max-w-4xl bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Promo Review: {selectedPromo.title || selectedPromo.id}</h3>
              <button onClick={() => setSelectedPromo(null)} className="p-2 rounded-lg bg-[#242837]"><X className="w-4 h-4" /></button>
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-sm">
              <div className="space-y-2">
                <p><span className="text-[#8b90a5]">Title:</span> {getPromoString(selectedPromo, ['title'])}</p>
                <p><span className="text-[#8b90a5]">User:</span> {getPromoString(selectedPromo, ['username', 'userId'])}</p>
                <p><span className="text-[#8b90a5]">Status:</span> {getPromoString(selectedPromo, ['status'])}</p>
                <p><span className="text-[#8b90a5]">Submission Type:</span> {getPromoString(selectedPromo, ['submissionType'])}</p>
                <p><span className="text-[#8b90a5]">Media Type:</span> {getPromoString(selectedPromo, ['mediaType'])}</p>
                <p><span className="text-[#8b90a5]">Budget Credits:</span> {Number(getPromoValue(selectedPromo, ['budgetCredits']) || 0).toLocaleString()}</p>
                <p><span className="text-[#8b90a5]">Target Drop:</span> {getPromoString(selectedPromo, ['targetDropId'])}</p>
                <p>
                  <span className="text-[#8b90a5]">Target URL:</span>{' '}
                  {getPromoValue(selectedPromo, ['targetUrl', 'ctaUrl']) ? (
                    <a
                      href={String(getPromoValue(selectedPromo, ['targetUrl', 'ctaUrl']))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#6c63ff] no-underline"
                    >
                      Open Target
                    </a>
                  ) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#8b90a5] mb-1">Media Preview</p>
                {(() => {
                  const preview = getPromoPreview(selectedPromo);
                  if (preview.kind === 'image') {
                    return (
                      <img
                        src={preview.src}
                        alt="Promo preview"
                        className="w-full max-h-[260px] object-contain rounded-lg border border-[#2e3348] bg-black"
                      />
                    );
                  }
                  if (preview.kind === 'audio') {
                    return <audio controls src={preview.src} className="w-full" preload="none" />;
                  }
                  if (preview.kind === 'video-file') {
                    return <video controls src={preview.src} className="w-full max-h-[260px] rounded-lg border border-[#2e3348] bg-black" preload="metadata" />;
                  }
                  if (preview.kind === 'video-embed') {
                    return (
                      <div className="w-full aspect-video rounded-lg border border-[#2e3348] overflow-hidden bg-black">
                        <iframe
                          src={preview.src}
                          title="Promo video preview"
                          className="w-full h-full"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                        />
                      </div>
                    );
                  }
                  if (preview.kind === 'link') {
                    return (
                      <a href={preview.src} target="_blank" rel="noopener noreferrer" className="text-[#6c63ff] no-underline">
                        Open media link
                      </a>
                    );
                  }
                  <p className="text-sm text-[#8b90a5]">No preview media available.</p>
                  return null;
                })()}
                <p className="text-[#8b90a5] mt-3 mb-1">Description</p>
                <p className="text-sm text-[#c0c4d4] whitespace-pre-wrap">{getPromoString(selectedPromo, ['description'])}</p>
                <div className="mt-3">
                  <p className="text-[#8b90a5] mb-1">Tags</p>
                  <div className="flex flex-wrap gap-2">
                    {getPromoTags(selectedPromo).length > 0 ? getPromoTags(selectedPromo).map((tag) => (
                      <span key={tag} className="px-2 py-1 rounded-full bg-[#242837] border border-[#2e3348] text-xs text-[#c0c4d4]">{tag}</span>
                    )) : <span className="text-sm text-[#8b90a5]">—</span>}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex gap-2">
              <button className="px-3 py-2 rounded bg-emerald-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/promos/${encodeURIComponent(selectedPromo.id)}/approve`, { adminNotes: '' });
                setSelectedPromo(null);
              }}>Approve</button>
              <button className="px-3 py-2 rounded bg-amber-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/promos/${encodeURIComponent(selectedPromo.id)}/hold`, { adminNotes: '' });
                setSelectedPromo(null);
              }}>Hold</button>
              <button className="px-3 py-2 rounded bg-red-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/promos/${encodeURIComponent(selectedPromo.id)}/reject`, { adminNotes: '' });
                setSelectedPromo(null);
              }}>Reject</button>
            </div>
          </div>
        </div>
      )}

      {selectedPurchase && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setSelectedPurchase(null)}>
          <div className="w-full max-w-4xl bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Purchase Details: {selectedPurchase.id}</h3>
              <button onClick={() => setSelectedPurchase(null)} className="p-2 rounded-lg bg-[#242837]"><X className="w-4 h-4" /></button>
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-sm mb-4">
              <div className="space-y-1">
                <p><span className="text-[#8b90a5]">User:</span> {selectedPurchase.username || selectedPurchase.userId || '—'}</p>
                <p><span className="text-[#8b90a5]">Method:</span> {String(selectedPurchase.paymentMethod || '—').toUpperCase()}</p>
                <p><span className="text-[#8b90a5]">Status:</span> <span className={`text-xs px-2 py-1 rounded-full border ${statusPill(selectedPurchase.status)}`}>{selectedPurchase.status}</span></p>
                <p><span className="text-[#8b90a5]">Credits:</span> {Number(selectedPurchase.credits || 0).toLocaleString()}</p>
                <p><span className="text-[#8b90a5]">Amount:</span> ${Number(selectedPurchase.amountPaid || 0).toFixed(2)}</p>
              </div>
              <div className="space-y-1">
                <p><span className="text-[#8b90a5]">Created:</span> {fmtDate(selectedPurchase.created_at)}</p>
                <p><span className="text-[#8b90a5]">Updated:</span> {fmtDate(selectedPurchase.updated_at)}</p>
                <p><span className="text-[#8b90a5]">Chain:</span> {String(selectedPurchase.chain || '—').toUpperCase()}</p>
                <p><span className="text-[#8b90a5]">Wallet:</span> {String(selectedPurchase.walletAddress || '—')}</p>
                <p><span className="text-[#8b90a5]">Tx Hash:</span> {String(selectedPurchase.txHash || selectedPurchase.txid || '—')}</p>
              </div>
            </div>

            <div className="bg-[#151822] border border-[#2e3348] rounded-lg p-3 mb-4">
              <h4 className="text-sm font-semibold mb-2">Stripe Details</h4>
              <div className="grid md:grid-cols-2 gap-2 text-sm">
                <p><span className="text-[#8b90a5]">Payment Intent:</span> <span className="font-mono text-xs break-all">{String(selectedPurchase.stripePaymentIntentId || '—')}</span></p>
                <p><span className="text-[#8b90a5]">Charge ID:</span> <span className="font-mono text-xs break-all">{String(selectedPurchase.stripeChargeId || '—')}</span></p>
                <p><span className="text-[#8b90a5]">Checkout Session:</span> <span className="font-mono text-xs break-all">{String(selectedPurchase.stripeCheckoutSessionId || '—')}</span></p>
                <p><span className="text-[#8b90a5]">Customer ID:</span> <span className="font-mono text-xs break-all">{String(selectedPurchase.stripeCustomerId || '—')}</span></p>
                <p><span className="text-[#8b90a5]">Subscription ID:</span> <span className="font-mono text-xs break-all">{String(selectedPurchase.stripeSubscriptionId || '—')}</span></p>
              </div>
            </div>

            <details className="bg-[#151822] border border-[#2e3348] rounded-lg p-3">
              <summary className="cursor-pointer text-sm font-semibold">Raw Record</summary>
              <pre className="mt-2 text-xs overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(selectedPurchase, null, 2)}</pre>
            </details>

            <div className="mt-4 flex gap-2">
              <button className="px-3 py-2 rounded bg-emerald-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/purchases/${encodeURIComponent(selectedPurchase.id)}/approve`);
                setSelectedPurchase(null);
              }}>Approve</button>
              <button className="px-3 py-2 rounded bg-amber-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/purchases/${encodeURIComponent(selectedPurchase.id)}/processing`);
                setSelectedPurchase(null);
              }}>Hold</button>
              <button className="px-3 py-2 rounded bg-red-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/purchases/${encodeURIComponent(selectedPurchase.id)}/reject`);
                setSelectedPurchase(null);
              }}>Reject</button>
            </div>
          </div>
        </div>
      )}

      {selectedSubscription && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setSelectedSubscription(null)}>
          <div className="w-full max-w-4xl bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Subscription Details: {selectedSubscription.stripe_subscription_id || selectedSubscription.id}</h3>
              <button onClick={() => setSelectedSubscription(null)} className="p-2 rounded-lg bg-[#242837]"><X className="w-4 h-4" /></button>
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-sm mb-4">
              <div className="space-y-1">
                <p><span className="text-[#8b90a5]">User:</span> {selectedSubscription.username || selectedSubscription.user_id || '—'}</p>
                <p><span className="text-[#8b90a5]">Plan:</span> {selectedSubscription.plan_name || selectedSubscription.plan_id || '—'}</p>
                <p><span className="text-[#8b90a5]">Status:</span> <span className={`text-xs px-2 py-1 rounded-full border ${statusPill(selectedSubscription.status)}`}>{selectedSubscription.status}</span></p>
                <p><span className="text-[#8b90a5]">Cancel At Period End:</span> {selectedSubscription.cancel_at_period_end ? 'Yes' : 'No'}</p>
                <p><span className="text-[#8b90a5]">Trial Start:</span> {fmtDate(selectedSubscription.trial_start)}</p>
                <p><span className="text-[#8b90a5]">Trial End:</span> {fmtDate(selectedSubscription.trial_end)}</p>
              </div>
              <div className="space-y-1">
                <p><span className="text-[#8b90a5]">Subscription ID:</span> <span className="font-mono text-xs break-all">{selectedSubscription.stripe_subscription_id || '—'}</span></p>
                <p><span className="text-[#8b90a5]">Customer ID:</span> <span className="font-mono text-xs break-all">{selectedSubscription.stripe_customer_id || '—'}</span></p>
                <p><span className="text-[#8b90a5]">Period Start:</span> {fmtDate(selectedSubscription.current_period_start)}</p>
                <p><span className="text-[#8b90a5]">Period End:</span> {fmtDate(selectedSubscription.current_period_end)}</p>
                <p><span className="text-[#8b90a5]">Canceled At:</span> {fmtDate(selectedSubscription.canceled_at)}</p>
                <p><span className="text-[#8b90a5]">Updated At:</span> {fmtDate(selectedSubscription.updated_at || selectedSubscription.created_at)}</p>
              </div>
            </div>

            <details className="bg-[#151822] border border-[#2e3348] rounded-lg p-3 mb-4">
              <summary className="cursor-pointer text-sm font-semibold">Raw Record</summary>
              <pre className="mt-2 text-xs overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(selectedSubscription, null, 2)}</pre>
            </details>

            <div className="mt-4 flex gap-2">
              <button className="px-3 py-2 rounded bg-emerald-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(selectedSubscription.stripe_subscription_id || ''))}/approve`);
                setSelectedSubscription(null);
              }}>Approve</button>
              <button className="px-3 py-2 rounded bg-amber-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(selectedSubscription.stripe_subscription_id || ''))}/processing`);
                setSelectedSubscription(null);
              }}>Hold</button>
              <button className="px-3 py-2 rounded bg-red-700/40 text-sm" onClick={() => {
                void runAction(`/api/review/stripe/subscription/${encodeURIComponent(String(selectedSubscription.stripe_subscription_id || ''))}/reject`);
                setSelectedSubscription(null);
              }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {selectedDropId && selectedDropDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setSelectedDropId('')}>
          <div className="w-full max-w-4xl bg-[#1a1d27] border border-[#2e3348] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Drop Review: {String(selectedDropDetail.title || selectedDropDetail.id || 'Drop')}</h3>
              <button onClick={() => setSelectedDropId('')} className="p-2 rounded-lg bg-[#242837]"><X className="w-4 h-4" /></button>
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              <button onClick={() => setDropModalTab('basic')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'basic' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Basic Info</button>
              <button onClick={() => setDropModalTab('technical')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'technical' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Technical Info</button>
              <button onClick={() => setDropModalTab('pricing')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'pricing' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Pricing</button>
              <button onClick={() => setDropModalTab('scheduling')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'scheduling' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Scheduling</button>
              <button onClick={() => setDropModalTab('contributions')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'contributions' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Contributions/Earnings</button>
              <button onClick={() => setDropModalTab('burn')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'burn' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Burn Engine</button>
              <button onClick={() => setDropModalTab('engagement')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'engagement' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Engagement</button>
              <button onClick={() => setDropModalTab('media')} className={`px-2.5 py-1.5 rounded text-xs ${dropModalTab === 'media' ? 'bg-[#6c63ff] text-white' : 'bg-[#242837] text-[#c0c4d4]'}`}>Media Links</button>
            </div>

            {dropModalTab === 'basic' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Title:</span> {getDropString(['title'])}</p>
                  <p><span className="text-[#8b90a5]">Creator:</span> {getDropString(['creatorName'])}</p>
                  <p><span className="text-[#8b90a5]">Type:</span> {getDropString(['fileType'])}</p>
                  <p><span className="text-[#8b90a5]">Tags:</span> {Array.isArray(selectedDropDetail.tags) && selectedDropDetail.tags.length > 0 ? selectedDropDetail.tags.join(', ') : '—'}</p>
                </div>
                <div>
                  <p className="text-[#8b90a5] mb-1">Description</p>
                  <p className="text-sm text-[#c0c4d4] whitespace-pre-wrap">{getDropString(['description'])}</p>
                  {Boolean(getDropValue(['thumbnailUrl'])) && (
                    <img
                      src={String(getDropValue(['thumbnailUrl']))}
                      alt="Drop thumbnail"
                      className="mt-3 w-full max-h-[240px] object-cover rounded-lg border border-[#2e3348]"
                    />
                  )}
                </div>
              </div>
            )}

            {dropModalTab === 'technical' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Username:</span> {getDropString(['creatorName'])}</p>
                  <p><span className="text-[#8b90a5]">User ID:</span> {getDropString(['creatorId'])}</p>
                  <p><span className="text-[#8b90a5]">Drop ID:</span> {getDropString(['id'])}</p>
                  <p><span className="text-[#8b90a5]">Email:</span> {getDropString(['creatorEmail'])}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Type:</span> {getDropString(['fileType'])}</p>
                  <p><span className="text-[#8b90a5]">Status:</span> {getDropString(['status'])}</p>
                  <p><span className="text-[#8b90a5]">MIME Type:</span> {getDropString(['mimeType'])}</p>
                  <p><span className="text-[#8b90a5]">File Size:</span> {getDropString(['fileSize'])}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'pricing' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Base Price:</span> {getDropString(['basePrice'])}</p>
                  <p><span className="text-[#8b90a5]">Discounts Disabled:</span> {String(Boolean(getDropValue(['discountsDisabled'])))}</p>
                  <p><span className="text-[#8b90a5]">Daily Decay %:</span> {getDropString(['dailyPriceDecayPct'])}</p>
                  <p><span className="text-[#8b90a5]">Volume Decay %:</span> {getDropString(['volumeDecayPct'])}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Volume Step:</span> {getDropString(['volumeDecayStep'])}</p>
                  <p><span className="text-[#8b90a5]">Goal:</span> {getDropNumber(['goalAmount']).toLocaleString()}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'scheduling' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Fuse (Time Left):</span> {formatMillisecondsToSeconds(getDropValue(['fuseTime', 'fuse_time', 'fusetime']))}  OR {formatMillisecondsToHours(getDropValue(['fuseTime', 'fuse_time', 'fusetime']))}</p>
                  <p><span className="text-[#8b90a5]">Created At:</span> {fmtDate(getDropValue(['created_at', 'createdAt']) as string)}</p>
                  <p><span className="text-[#8b90a5]">Expires At:</span> {fmtDate(getDropValue(['expiresAt']) as string)}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Scheduled Drop:</span> {fmtDate(getDropValue(['scheduledDropTime']) as string)}</p>
                  <p><span className="text-[#8b90a5]">Actual Drop:</span> {fmtDate(getDropValue(['actualDropTime']) as string)}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'contributions' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  {/* goal amount */}
                  <p><span className="text-[#8b90a5]">Goal Amount:</span> {getDropNumber(['goalAmount']).toLocaleString()}</p>
                  <p><span className="text-[#8b90a5]">Current Contributions:</span> {getDropNumber(['currentContributions']).toLocaleString()}</p>
                  <p><span className="text-[#8b90a5]">Contributor Count:</span> {getDropNumber(['contributorCount']).toLocaleString()}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Total Revenue:</span> {getDropString(['totalRevenue'])}</p>
                  <p><span className="text-[#8b90a5]">Total Downloads:</span> {getDropString(['totalDownloads'])}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'burn' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Momentum:</span> {getDropString(['momentum'])}</p>
                  <p><span className="text-[#8b90a5]">Burn Rate:</span> {getDropString(['burnRate'])}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Sensitivity:</span> {getDropString(['sensitivity'])}</p>
                  <p><span className="text-[#8b90a5]">Decay Constant:</span> {getDropString(['decayConstant'])}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'engagement' && (
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Views:</span> {getDropNumber(['views', 'view']).toLocaleString()}</p>
                  <p><span className="text-[#8b90a5]">Likes:</span> {getDropNumber(['likeCount']).toLocaleString()}</p>
                  <p><span className="text-[#8b90a5]">Dislikes:</span> {getDropNumber(['dislikeCount']).toLocaleString()}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-[#8b90a5]">Avg Rating:</span> {getDropString(['avgRating'])}</p>
                  <p><span className="text-[#8b90a5]">Review Count:</span> {getDropNumber(['reviewCount']).toLocaleString()}</p>
                </div>
              </div>
            )}

            {dropModalTab === 'media' && (
              <div className="space-y-2 text-sm">
                <p>
                  <span className="text-[#8b90a5]">Trailer:</span>{' '}
                  {getDropValue(['trailerUrl']) ? (
                    <a href={String(getDropValue(['trailerUrl']))} target="_blank" rel="noopener noreferrer" className="text-[#6c63ff] no-underline">Open Trailer</a>
                  ) : '—'}
                </p>
                <p>
                  <span className="text-[#8b90a5]">Thumbnail:</span>{' '}
                  {getDropValue(['thumbnailUrl']) ? (
                    <a href={String(getDropValue(['thumbnailUrl']))} target="_blank" rel="noopener noreferrer" className="text-[#6c63ff] no-underline">Open Thumbnail</a>
                  ) : '—'}
                </p>
                <p>
                  <span className="text-[#8b90a5]">Drop File:</span>{' '}
                  {getDropValue(['filePath']) ? (
                    <span className="break-all">{String(getDropValue(['filePath']))}</span>
                  ) : '—'}
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button className="px-3 py-2 rounded bg-emerald-700/40 text-sm" onClick={() => void runAction(`/api/review/drop/${encodeURIComponent(selectedDropId)}/approve`)}>Approve</button>
              <button className="px-3 py-2 rounded bg-amber-700/40 text-sm" onClick={() => void runAction(`/api/review/drop/${encodeURIComponent(selectedDropId)}/reject`)}>Reject</button>
              <button className="px-3 py-2 rounded bg-red-700/40 text-sm" onClick={() => void runAction(`/api/review/drop/${encodeURIComponent(selectedDropId)}/remove`)}>Remove</button>
              <a href={`/drop/${encodeURIComponent(selectedDropId)}/edit`} target="_blank" rel="noopener noreferrer" className="px-3 py-2 rounded bg-[#242837] text-sm text-[#e1e4ed] no-underline">Open Edit Page</a>
              <a href={`/drop/${encodeURIComponent(selectedDropId)}/review`} target="_blank" rel="noopener noreferrer" className="px-3 py-2 rounded bg-[#242837] text-sm text-[#e1e4ed] no-underline">Open Review Page</a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
