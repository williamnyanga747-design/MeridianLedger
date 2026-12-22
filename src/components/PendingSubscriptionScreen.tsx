import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  LogOut,
  PhoneCall,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { PendingSubscriptionInfo } from '../types/lrms';

interface PendingSubscriptionScreenProps {
  info: PendingSubscriptionInfo;
  onUpdated: (updated: PendingSubscriptionInfo) => void;
  onBackToSignIn: () => void;
}

export function PendingSubscriptionScreen({
  info,
  onUpdated,
  onBackToSignIn,
}: PendingSubscriptionScreenProps) {
  const [txId, setTxId] = useState(info.transactionId || '');
  const [receiptFile, setReceiptFile] = useState<{
    name: string;
    mime: string;
    dataUrl: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  function handleFileChange(file: File | null) {
    if (!file) {
      setReceiptFile(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({
        type: 'err',
        msg: 'Receipt file must be 2MB or smaller (PNG, JPG, WEBP, or PDF).',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFeedback(null);
        setReceiptFile({
          name: file.name,
          mime: file.type || 'image/png',
          dataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleUpdateSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = txId.trim();
    if (!cleaned) {
      setFeedback({ type: 'err', msg: 'Please enter a valid Payment Ref / Transaction ID.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/public/pending-subscription/update-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${info.pendingToken}`,
        },
        body: JSON.stringify({
          pendingToken: info.pendingToken,
          transactionId: cleaned,
          receiptName: receiptFile?.name,
          receiptMime: receiptFile?.mime,
          receiptDataUrl: receiptFile?.dataUrl,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          type: 'err',
          msg: json?.error || 'Could not update payment reference. Please sign in again.',
        });
        return;
      }
      if (json?.pendingSubscription) {
        onUpdated(json.pendingSubscription as PendingSubscriptionInfo);
      }
      setReceiptFile(null);
      setFeedback({
        type: 'ok',
        msg:
          json?.message ||
          'Payment reference updated. Your company remains queued for verification.',
      });
    } catch {
      setFeedback({ type: 'err', msg: 'Network error while updating payment reference.' });
    } finally {
      setSubmitting(false);
    }
  }

  const formattedAmount = Number(info.planAmount || 0).toLocaleString('en-US', {
    maximumFractionDigits: 0,
  });
  const planDisplay = info.planTier
    ? `${info.planTier}${Number(info.planAmount || 0) > 0 ? ` (${info.currency} ${formattedAmount})` : ''}`
    : `${info.currency} ${formattedAmount}`;

  return (
    <div className="min-h-screen bg-[#1A202C] text-slate-100 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-lg bg-[#232A36] border border-amber-500/35 rounded-xl shadow-2xl p-6 sm:p-8 space-y-5">
        {/* Top Icon Badge */}
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-14 h-14 rounded-full bg-amber-500/10 border border-amber-400/40 flex items-center justify-center">
            <CreditCard className="w-6 h-6 text-amber-400" />
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-wide text-white uppercase">
            Subscription Pending Approval
          </h1>
          <p className="text-xs font-semibold text-amber-400 tracking-wide">
            Payment Verification Required
          </p>
        </div>

        {/* Registration Summary Card */}
        <div className="bg-[#1B222D] border border-slate-700/70 rounded-lg p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-400">Company:</span>
            <span className="font-semibold text-white text-right">{info.companyName}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-400">Plan Tier:</span>
            <span className="font-mono font-semibold text-amber-300 text-right">{planDisplay}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-400">Payment Ref / Receipt #:</span>
            <span className="font-mono font-bold text-emerald-400 text-right break-all">
              {info.transactionId || 'NOT SUBMITTED'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-slate-400">Approval Status:</span>
            <span className="px-2.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-[10px] font-bold tracking-wider uppercase text-amber-300">
              Pending Super Admin Review
            </span>
          </div>
        </div>

        {/* Official Payment Details (live from DB payment_settings) */}
        <div className="bg-[#1B222D] border border-slate-700/70 rounded-lg p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-amber-400 font-semibold">
              <PhoneCall className="w-3.5 h-3.5 shrink-0" />
              <span>Official Payment Details</span>
            </div>
            <span className="text-[11px] font-medium text-sky-400">Manual Payment</span>
          </div>

          {info.paymentSettings ? (
            <div className="space-y-1.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">Provider:</span>
                <span className="font-semibold text-emerald-300">
                  {info.paymentSettings.providerName}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">Account Name:</span>
                <span className="font-semibold text-sky-300">
                  {info.paymentSettings.accountName}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">Account / Pay Number:</span>
                <span className="font-mono font-bold text-amber-300">
                  {info.paymentSettings.accountNumber || '—'}
                </span>
              </div>
              {info.paymentSettings.instructions && (
                <p className="text-[11px] text-slate-300/90 leading-relaxed pt-1 border-t border-slate-700/60">
                  {info.paymentSettings.instructions}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">
              Payment instructions are not currently configured. Please contact the platform
              administrator to confirm your transfer details.
            </p>
          )}
        </div>

        <p className="text-xs text-slate-300 text-center leading-relaxed px-2">
          Your registration and payment details have been logged in the review queue. Once verified,
          your subscription period will be activated and full system features unlocked.
        </p>

        {/* Update Payment Ref / Receipt # Form */}
        <form
          onSubmit={handleUpdateSubmit}
          className="bg-[#1B222D] border border-slate-700/80 rounded-lg p-4 space-y-3 text-xs"
        >
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
            Update Payment Ref / Receipt #
          </p>

          {feedback && (
            <div
              role="alert"
              className={`p-2.5 rounded border text-xs flex items-start gap-2 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-red-500/15 border-red-500/40 text-red-300'
              }`}
            >
              {feedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{feedback.msg}</span>
            </div>
          )}

          <div>
            <label htmlFor="pending-tx-id" className="block text-[11px] text-slate-400 mb-1">
              Payment Transaction ID / Receipt Number *
            </label>
            <input
              id="pending-tx-id"
              type="text"
              required
              maxLength={120}
              placeholder="e.g. W234ETR65"
              value={txId}
              onChange={(e) => setTxId(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-[#11161F] border border-slate-600/80 text-emerald-300 font-mono placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label htmlFor="pending-receipt-upload" className="block text-[11px] text-slate-400 mb-1">
              Replace Receipt File (optional · PNG, JPG, WEBP, PDF max 2MB)
            </label>
            <label
              htmlFor="pending-receipt-upload"
              className="w-full px-3 py-2 rounded-md bg-[#11161F] border border-dashed border-slate-600 hover:border-amber-400/70 flex items-center gap-2 cursor-pointer text-slate-300"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">
                {receiptFile
                  ? receiptFile.name
                  : info.receiptName
                    ? `Current: ${info.receiptName}`
                    : 'Choose new receipt file...'}
              </span>
              <input
                id="pending-receipt-upload"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                className="sr-only"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#181E27] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
            <span>{submitting ? 'Saving Payment Reference...' : 'Update Payment Ref / Receipt'}</span>
          </button>
        </form>

        {/* Bottom Actions */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={onBackToSignIn}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-600 hover:bg-slate-700/50 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </button>
          <button
            type="button"
            onClick={onBackToSignIn}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-700/60 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
