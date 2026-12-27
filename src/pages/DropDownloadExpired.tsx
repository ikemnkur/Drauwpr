import { useParams, Link, useNavigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { mapDrop, type ServerDrop } from '../hooks/useData';
import PriceDisplay from '../components/PriceDisplay';
import type { Drop } from '../types';
import { Download, Tag, HardDrive, Check, Loader2, Lock, ChevronDown, ChevronUp, Share2, Link2, MessageCircle, Send, Calendar } from 'lucide-react';
import XIcon from '@mui/icons-material/X';
import FacebookIcon from '@mui/icons-material/Facebook';

interface PricePreview {
  basePrice: number;
  contributedAmount: number;
  contributorDiscountPct: number;
  timeDecayDiscountPct: number;
  volumeDecayDiscountPct: number;
  totalDiscountPct: number;
  finalPrice: number;
  alreadyDownloaded: boolean;
  isCreator: boolean;
  isFree: boolean;
}

function toYouTubeEmbed(url: string): string | null {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/|youtube\.com\/shorts\/)([-\w]+)/);
  return m ? `https://www.youtube.com/embed/${m[1]}` : null;
}

export default function DropDownloadExpired() {
  const { id } = useParams<{ id: string }>();
  const { drops } = useApp();
  const { isAuthenticated, updateBalance } = useAuth();
  const navigate = useNavigate();
  const localDrop = drops.find((d) => d.id === id);
  const [fetchedDrop, setFetchedDrop] = useState<Drop | null>(null);
  const [loading, setLoading] = useState(true);
  const [pricePreview, setPricePreview] = useState<PricePreview | null>(null);
  const [dlState, setDlState] = useState<'idle' | 'purchasing' | 'downloading' | 'done' | 'free'>('idle');
  const [dlError, setDlError] = useState<string | null>(null);
  const [showPriceDetail, setShowPriceDetail] = useState(false);
  const [copiedInline, setCopiedInline] = useState(false);

  const drop = localDrop ?? fetchedDrop;
  const isReleased = drop?.status === 'dropped' || drop?.status === 'expired';

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const promises: Promise<void>[] = [];

    if (!localDrop) {
      promises.push(
        api.get<ServerDrop>(`/api/drops/${id}`)
          .then((raw) => { if (!cancelled) setFetchedDrop(mapDrop(raw)); })
          .catch(() => {})
      );
    }

    Promise.all(promises).finally(() => {
      if (!cancelled) setLoading(false);
    });

    // Price preview (soft-auth: works logged in or out)
    api.get<PricePreview>(`/api/drops/${id}/price-preview`)
      .then((p) => { if (!cancelled) setPricePreview(p); })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [id, localDrop]);

  // Redirect away if the drop isn't purchasable
  useEffect(() => {
    if (!drop || !id) return;
    if (drop.status !== 'dropped' && drop.status !== 'expired') {
      navigate(`/drop/${id}`, { replace: true });
    }
  }, [drop, id, navigate]);

  if (loading) {
    return (
      <div className="text-center py-20">
        <p className="text-text-muted">Loading…</p>
      </div>
    );
  }

  if (!drop) {
    return (
      <div className="text-center py-20">
        <p className="text-text-muted">Drop not found.</p>
        <Link to="/" className="text-brand underline text-sm mt-2 block">Back to dashboard</Link>
      </div>
    );
  }

  async function handleDownload() {
    if (!drop || !isReleased) {
      setDlError('This drop is not available for purchase.');
      return;
    }

    if (!isAuthenticated) {
      navigate(`/login?redirect=/drop/${id}`);
      return;
    }
    if (pricePreview?.isFree || pricePreview?.isCreator) {
      setDlState('free');
    } else {
      setDlState('purchasing');
      setDlError(null);
      try {
        await api.post(`/api/drops/${id}/download`, {});
      } catch (e: any) {
        if (!e.message?.toLowerCase().includes('already')) {
          setDlError(e.message || 'Purchase failed');
          setDlState('idle');
          return;
        }
      }
    }
    setDlState('downloading');
    try {
      const { url, filename } = await api.get<{ url: string; filename: string }>(`/api/drops/${id}/download-url`);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `drop-${id}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setDlState('done');
      const timestamp = Date.now();
      if (id) {
        localStorage.setItem(`drop-download-${id}`, timestamp.toString());
      }
      setPricePreview((p) => p ? { ...p, alreadyDownloaded: true } : p);
      if (pricePreview?.finalPrice && !pricePreview.isFree && !pricePreview.isCreator) {
        updateBalance(-pricePreview.finalPrice);
      }
    } catch (e: any) {
      setDlError(e.message || 'Download failed');
      setDlState('idle');
    }
    
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Hero — YouTube trailer or thumbnail fallback */}
      {drop.trailerUrl && toYouTubeEmbed(drop.trailerUrl) ? (
        <div className="aspect-video rounded-2xl overflow-hidden bg-black shadow-lg">
          <iframe
            src={toYouTubeEmbed(drop.trailerUrl)!}
            title="Product Trailer"
            className="w-full h-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : drop.thumbnailUrl ? (
        <div className="aspect-video rounded-2xl overflow-hidden bg-surface-2 shadow-lg">
          <img src={drop.thumbnailUrl} alt={drop.title} className="w-full h-full object-cover" />
        </div>
      ) : (
        <div className="aspect-video bg-surface-2 rounded-2xl flex items-center justify-center">
          <div className="text-center text-text-muted">
            <div className="text-5xl mb-2">🎬</div>
            <p className="text-sm">No trailer available</p>
          </div>
        </div>
      )}

      {/* Title + creator + tags */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-text mb-2">{drop.title}</h1>

          {/* Creator row */}
          <div className="flex items-center gap-3 flex-wrap text-sm text-text-muted mb-2">
            <Link
              to={`/user/${drop.creatorId}`}
              className="flex items-center gap-2 hover:text-brand transition no-underline"
            >
              <div className="w-8 h-8 rounded-full bg-surface-3 border border-surface-3 flex items-center justify-center text-xs font-bold text-brand overflow-hidden shrink-0">
                {drop.creatorAvatar
                  ? <img src={drop.creatorAvatar} alt={drop.creatorName} className="w-full h-full object-cover" />
                  : drop.creatorName[0].toUpperCase()
                }
              </div>
              <div>
                <p className="text-text font-semibold leading-tight">{drop.creatorName}</p>
                <p className="text-[11px] text-text-muted">Creator</p>
              </div>
            </Link>
            <span className="text-surface-3">|</span>
            <span className="flex items-center gap-1"><HardDrive className="w-4 h-4" /> {drop.fileSize}</span>
            <span className="flex items-center gap-1"><Tag className="w-4 h-4" /> {drop.fileType}</span>
            {/* drop date */}
            <span className="flex items-center gap-1"><Calendar className="w-4 h-4" /> {new Date(drop.createdAt).toLocaleDateString()}</span>
          </div>

          <p className="text-sm text-text-muted leading-relaxed">{drop.description}</p>
        </div>

        {/* Tags */}
        {drop.tags.length > 0 && (
          <div className="flex gap-2 flex-wrap shrink-0">
            {drop.tags.map((t) => (
              <span key={t} className="bg-surface-2 text-text-muted text-xs px-2 py-0.5 rounded-full">
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>

     
      {/* Price, download & contributors */}
      <div className="grid grid-cols-1 md:grid-cols-1 gap-6">
        <div className="space-y-4">
          <PriceDisplay
            drop={{ ...drop, basePrice: drop.buyPrice ?? (drop.basePrice < 1000 ? 1000 : drop.basePrice) }}
            userContribution={pricePreview?.contributedAmount ?? 0}
            pricePreview={pricePreview}
          />

          {/* Price detail toggle */}
          {pricePreview && pricePreview.totalDiscountPct > 0 && (
            <button
              onClick={() => setShowPriceDetail((v) => !v)}
              className="w-full flex items-center justify-between text-xs text-text-muted hover:text-text transition-colors px-1"
            >
              <span>Discount breakdown</span>
              {showPriceDetail ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          )}
          {showPriceDetail && pricePreview && (
            <div className="bg-surface-2 rounded-xl p-3 space-y-1 text-xs">
              {pricePreview.contributorDiscountPct > 0 && (
                <div className="flex justify-between text-success">
                  <span>Contributor discount</span>
                  <span>-{pricePreview.contributorDiscountPct.toFixed(1)}%</span>
                </div>
              )}
              {pricePreview.timeDecayDiscountPct > 0 && (
                <div className="flex justify-between text-brand">
                  <span>Time decay discount</span>
                  <span>-{pricePreview.timeDecayDiscountPct.toFixed(1)}%</span>
                </div>
              )}
              {pricePreview.volumeDecayDiscountPct > 0 && (
                <div className="flex justify-between text-text-muted">
                  <span>Volume discount</span>
                  <span>-{pricePreview.volumeDecayDiscountPct.toFixed(1)}%</span>
                </div>
              )}
              <div className="border-t border-surface-3 pt-1 flex justify-between font-semibold text-text">
                <span>Total discount</span>
                <span>-{pricePreview.totalDiscountPct.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {/* Download button */}
          {pricePreview?.alreadyDownloaded ? (
            <button
              onClick={handleDownload}
              disabled={dlState === 'downloading'}
              className="w-full py-3 rounded-xl bg-surface-3 text-text font-bold text-sm hover:bg-surface-2 transition-colors flex items-center justify-center gap-2"
            >
              {dlState === 'downloading' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5 text-success" />}
              Re-download
            </button>
          ) : (
            <button
              onClick={handleDownload}
              disabled={dlState === 'purchasing' || dlState === 'downloading'}
              className="w-full py-3 rounded-xl bg-success text-white font-bold text-sm hover:bg-success/90 disabled:opacity-60 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {dlState === 'purchasing' ? (
                <><Loader2 className="w-5 h-5 animate-spin" /> Purchasing…</>
              ) : dlState === 'downloading' ? (
                <><Loader2 className="w-5 h-5 animate-spin" /> Preparing download…</>
              ) : (
                <>
                  <Download className="w-5 h-5" />
                  {pricePreview?.isFree || pricePreview?.isCreator
                    ? 'Download Free'
                    : `Buy — ${pricePreview ? pricePreview.finalPrice.toLocaleString() : (drop.buyPrice ?? drop.basePrice).toLocaleString()} credits (no discount)`
                  }
                </>
              )}
            </button>
          )}
          {dlError && (
            <p className="text-danger text-xs mt-1 flex items-center gap-1">
              <Lock className="w-3 h-3" /> {dlError}
            </p>
          )}
          {!isAuthenticated && (
            <p className="text-xs text-text-muted text-center">
              <Link to="/login" className="text-brand underline">Sign in</Link> to download
            </p>
          )}

         
        </div>

        {/* <ContributorList contributors={contributors} /> */}
      </div>
 {/* Expired-purchase notice */}
      {drop.status === 'expired' && (
        <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-4 text-sm text-yellow-300">
          This drop is available for download: 
          Since either it expired before its goal was met or is eligible for contribution-skipping downloads. Download it now at full price (no discounts).
        </div>
      )}
       {/* Share box */}
          <div className="bg-surface-2 border border-surface-3 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-brand" />
              <p className="text-sm font-semibold text-text">Share this Drop</p>
            </div>

            {/* Copy link */}
            <div className="flex items-center gap-2">
              <div className="flex-1 bg-surface border border-surface-3 rounded-xl px-3 py-2 text-xs text-text-muted truncate font-mono select-all">
                {`${window.location.origin}/drop/${drop.id}/info`}
              </div>
              <button
                onClick={async () => {
                  const url = `${window.location.origin}/drop/${drop.id}/info`;
                  try { await navigator.clipboard.writeText(url); }
                  catch { const el = document.createElement('textarea'); el.value = url; el.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(el); el.select(); document.execCommand('copy'); document.body.removeChild(el); }
                  setCopiedInline(true);
                  setTimeout(() => setCopiedInline(false), 2000);
                }}
                className={[
                  'shrink-0 flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold transition',
                  copiedInline
                    ? 'bg-green-500/20 border border-green-500/40 text-green-400'
                    : 'bg-brand/10 border border-brand/30 text-brand hover:bg-brand/20',
                ].join(' ')}
              >
                {copiedInline ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                {copiedInline ? 'Copied!' : 'Copy'}
              </button>
            </div>

            {/* Social buttons */}
            {(() => {
              const url = `${window.location.origin}/drop/${drop.id}/info`;
              const text = `Check out "${drop.title}" on Drauwper 🔥`;
              return (
                <div className="grid grid-cols-2 gap-2">
                  <a href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-surface-3 text-xs text-text-muted hover:bg-[#1d9bf0]/10 hover:border-[#1d9bf0]/40 hover:text-[#1d9bf0] transition">
                    <XIcon style={{ fontSize: 14 }} className="shrink-0" /> X / Twitter
                  </a>
                  <a href={`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-surface-3 text-xs text-text-muted hover:bg-[#25d366]/10 hover:border-[#25d366]/40 hover:text-[#25d366] transition">
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" /> WhatsApp
                  </a>
                  <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-surface-3 text-xs text-text-muted hover:bg-[#1877f2]/10 hover:border-[#1877f2]/40 hover:text-[#1877f2] transition">
                    <FacebookIcon style={{ fontSize: 14 }} className="shrink-0" /> Facebook
                  </a>
                  <a href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-surface-3 text-xs text-text-muted hover:bg-[#2aabee]/10 hover:border-[#2aabee]/40 hover:text-[#2aabee] transition">
                    <Send className="w-3.5 h-3.5 shrink-0" /> Telegram
                  </a>
                </div>
              );
            })()}
          </div>

    </div>
  );
}
