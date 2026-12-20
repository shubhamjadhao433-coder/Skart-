import { FormEvent, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Database,
  LogOut,
  Package,
  ShieldCheck,
  User,
} from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { useStore } from '../context/StoreContext';
import { fetchCustomerPayments } from '../services/payment/razorpayClient';
import type { PublicPaymentRecord } from '../types/paymentGateway';
import { formatInr, validateIndianPincode } from '../utils/commerce';

type AuthTab = 'login' | 'register' | 'forgot';

export function AccountPage() {
  const {
    firebaseUser,
    authReady,
    isFirebaseAdmin,
    currentUser,
    registerWithEmail,
    loginWithEmail,
    sendPasswordReset,
    signInWithGoogle,
    signOutUser,
    updateProfileDetails,
    orders,
    cancelOrderDraft,
    navigate,
  } = useStore();

  const [tab, setTab] = useState<AuthTab>('login');
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');

  // Login / Register / Forgot fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [forgotEmail, setForgotEmail] = useState('');

  // Profile fields
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editStreet, setEditStreet] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editState, setEditState] = useState('');
  const [editPincode, setEditPincode] = useState('');
  const [payments, setPayments] = useState<PublicPaymentRecord[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);

  useEffect(() => {
    if (currentUser) {
      setEditName(currentUser.fullName ?? '');
      setEditPhone(currentUser.phone ?? '');
      setEditStreet(currentUser.defaultAddress?.street ?? '');
      setEditCity(currentUser.defaultAddress?.city ?? '');
      setEditState(currentUser.defaultAddress?.state ?? '');
      setEditPincode(currentUser.defaultAddress?.pincode ?? '');
    }
  }, [currentUser]);

  useEffect(() => {
    let active = true;
    if (!firebaseUser) {
      setPayments([]);
      return;
    }
    setPaymentsLoading(true);
    fetchCustomerPayments()
      .then((rows) => {
        if (active) setPayments(rows);
      })
      .catch(() => {
        if (active) setPayments([]);
      })
      .finally(() => {
        if (active) setPaymentsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const res = await signInWithGoogle();
    setBusy(false);
    if (!res.ok) setAuthError(res.error ?? 'Could not complete Google Sign-In.');
  };

  const handleEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const res = await loginWithEmail(loginEmail, loginPassword);
    setBusy(false);
    if (!res.ok) setAuthError(res.error ?? 'Could not sign in.');
  };

  const handleEmailRegister = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const res = await registerWithEmail({
      fullName: regName,
      email: regEmail,
      phone: regPhone,
      password: regPassword,
    });
    setBusy(false);
    if (!res.ok) setAuthError(res.error ?? 'Could not create account.');
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const res = await sendPasswordReset(forgotEmail);
    setBusy(false);
    if (res.ok) {
      setAuthNotice(res.message ?? 'Password reset email sent.');
    } else {
      setAuthError(res.error ?? 'Could not send reset email.');
    }
  };

  if (!authReady) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <p className="text-sm text-gray-500">Checking your account session…</p>
      </div>
    );
  }

  if (firebaseUser) {
    const displayName = currentUser?.fullName || firebaseUser.displayName || 'SKART Customer';
    const email = currentUser?.email || firebaseUser.email || '';
    const userOrders = orders.filter((o) => o.userId === firebaseUser.uid);

    const handleProfileSave = async (e: FormEvent) => {
      e.preventDefault();
      setSaveMessage('');
      setSaveError('');
      if (editPincode.trim() && !validateIndianPincode(editPincode.trim())) {
        setSaveError('Please enter a valid 6-digit PIN code or leave it blank.');
        return;
      }
      setSaving(true);
      const res = await updateProfileDetails({
        displayName: editName.trim() || displayName,
        phone: editPhone.trim(),
        street: editStreet.trim(),
        city: editCity.trim(),
        state: editState.trim(),
        preferredCity: editCity.trim() || undefined,
        preferredPincode: editPincode.trim() || undefined,
        pincode: editPincode.trim() || undefined,
      });
      setSaving(false);
      if (res.ok) {
        setSaveMessage('Profile and delivery details saved to Firestore.');
      } else {
        setSaveError(res.error ?? 'Unable to update profile.');
      }
    };

    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'My Account' }]} />

        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {firebaseUser.photoURL ? (
              <img
                src={firebaseUser.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-12 w-12 rounded-full border border-gray-200 object-cover"
              />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F5F3FF] text-[#7C3AED]">
                <User className="h-6 w-6" aria-hidden="true" />
              </div>
            )}
            <div>
              <h1 className="font-heading text-2xl font-bold text-[#111827]">{displayName}</h1>
              <p className="text-sm text-gray-600">
                {email} · Role: <span className="font-semibold text-[#111827]">{isFirebaseAdmin ? 'Admin' : 'Customer'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="mb-6 flex items-start gap-2.5 rounded-xl bg-[#F5F3FF] px-4 py-3 text-xs leading-relaxed text-[#4C1D95]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
          <span>
            Authenticated via Firebase. Your account, cart, wishlist, and order drafts are locked
            strictly to your user ID. External supplier APIs and payment capture are disabled until
            configured.
          </span>
        </div>

        {!firebaseUser.emailVerified && (
          <div className="mb-6 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-900">
            Please verify your email address from the verification link sent to {email} to protect
            your account and unlock full verification checks.
          </div>
        )}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <section className="rounded-2xl border border-gray-200 bg-white p-6 lg:col-span-5">
            <h2 className="font-heading text-lg font-bold text-[#111827]">Account &amp; Delivery Profile</h2>
            <form onSubmit={(e) => void handleProfileSave(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="prof-name" className="block text-sm font-medium text-[#111827]">
                  Full Name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="prof-email" className="block text-sm font-medium text-[#111827]">
                  Account Email
                </label>
                <input
                  id="prof-email"
                  type="email"
                  disabled
                  value={email}
                  className="mt-1.5 w-full rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-sm text-gray-500"
                />
              </div>
              <div>
                <label htmlFor="prof-phone" className="block text-sm font-medium text-[#111827]">
                  Mobile Number
                </label>
                <input
                  id="prof-phone"
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="9876543210"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="prof-street" className="block text-sm font-medium text-[#111827]">
                  Default Street Address
                </label>
                <input
                  id="prof-street"
                  type="text"
                  value={editStreet}
                  onChange={(e) => setEditStreet(e.target.value)}
                  placeholder="House no., building, street"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prof-city" className="block text-sm font-medium text-[#111827]">
                    City
                  </label>
                  <input
                    id="prof-city"
                    type="text"
                    value={editCity}
                    onChange={(e) => setEditCity(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prof-pin" className="block text-sm font-medium text-[#111827]">
                    PIN Code
                  </label>
                  <input
                    id="prof-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={editPincode}
                    onChange={(e) => setEditPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="400001"
                    className="tabular-nums mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="prof-state" className="block text-sm font-medium text-[#111827]">
                  State
                </label>
                <input
                  id="prof-state"
                  type="text"
                  value={editState}
                  onChange={(e) => setEditState(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              {saveError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {saveError}
                </p>
              )}
              {saveMessage && (
                <p role="status" className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{saveMessage}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </form>
          </section>

          <div className="space-y-6 lg:col-span-7">
            <section className="rounded-2xl border border-gray-200 bg-white p-6">
              <h2 className="font-heading text-lg font-bold text-[#111827]">Order History</h2>
              <p className="mt-1 text-xs text-gray-500">
                Track recent SKART order requests and verification status.
              </p>
              {userOrders.length === 0 ? (
                <div className="mt-6 rounded-xl bg-[#F3F4F6] px-6 py-10 text-center">
                  <Package className="mx-auto h-8 w-8 text-gray-400" aria-hidden="true" />
                  <p className="mt-2 text-sm text-gray-600">No orders placed for this account yet.</p>
                  <button
                    type="button"
                    onClick={() => navigate('/products')}
                    className="mt-4 rounded-lg bg-[#111827] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                  >
                    Start Shopping
                  </button>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {userOrders.map((order) => (
                    <div
                      key={order.orderId}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 p-4"
                    >
                      <div>
                        <p className="tabular-nums font-heading text-sm font-bold text-[#111827]">
                          {order.orderId}
                        </p>
                        <p className="text-xs text-gray-500">
                          {order.items.length} item(s) · {order.status} ·{' '}
                          {order.paymentMethod === 'cod' ? 'COD' : 'UPI'}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="tabular-nums text-sm font-bold text-[#111827]">
                          {formatInr(order.pricing.grandTotal)}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate(`/track-order?id=${encodeURIComponent(order.orderId)}`)}
                          className="text-xs font-semibold text-[#7C3AED] hover:underline"
                        >
                          View
                        </button>
                        {order.status === 'Pending Verification' && (
                          <button
                            type="button"
                            onClick={() => void cancelOrderDraft(order.orderId)}
                            className="text-xs font-medium text-gray-500 hover:text-red-600 hover:underline"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-gray-200 bg-white p-6">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                <h2 className="font-heading text-lg font-bold text-[#111827]">Payment History</h2>
              </div>
              <p className="mt-1 text-xs text-gray-500">
                Server-verified Razorpay transactions linked strictly to your account.
              </p>
              {paymentsLoading ? (
                <p className="mt-4 text-xs text-gray-500">Loading payment records…</p>
              ) : payments.length === 0 ? (
                <p className="mt-4 rounded-xl bg-[#F3F4F6] px-4 py-6 text-center text-xs text-gray-600">
                  No online payment transactions recorded for this account yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {payments.map((p) => (
                    <div
                      key={p.paymentId}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 p-4 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="tabular-nums font-heading text-sm font-bold text-[#111827]">
                          {p.paymentId} · Order {p.orderId}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-gray-500">
                          {p.razorpayPaymentId ?? p.razorpayOrderId}
                        </p>
                        <p className="mt-0.5 text-xs capitalize text-gray-600">
                          Status: {p.status.replace('_', ' ')}
                          {p.refundedAmountInr > 0
                            ? ` · Refunded ${formatInr(p.refundedAmountInr)}`
                            : ''}
                          {' · '}
                          {new Date(p.createdAtIso).toLocaleString('en-IN')}
                        </p>
                      </div>
                      <span className="tabular-nums font-heading text-base font-bold text-[#111827]">
                        {formatInr(p.amountInr)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {isFirebaseAdmin && (
              <section className="rounded-2xl border border-gray-200 bg-white p-6">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                  <h2 className="font-heading text-base font-bold text-[#111827]">
                    Store Administration
                  </h2>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-gray-600">
                  Manage live Firestore catalogue products, category mappings, customer orders, and supplier operations.
                </p>
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className="rounded-lg bg-[#7C3AED] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9]"
                  >
                    Open Admin Dashboard
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Account' }]} />

      <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F5F3FF] text-[#7C3AED]">
          <User className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-heading text-2xl font-bold text-[#111827]">
          {tab === 'login'
            ? 'Sign in to SKART'
            : tab === 'register'
              ? 'Create Customer Account'
              : 'Reset Password'}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-gray-600">
          Protected customer account powered by Firebase Authentication and Cloud Firestore.
        </p>

        {/* Google Sign-In */}
        <button
          type="button"
          onClick={() => void handleGoogleSignIn()}
          disabled={busy}
          className="mt-5 flex w-full items-center justify-center gap-3 rounded-lg bg-[#111827] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
        >
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs font-bold text-[#111827]"
            aria-hidden="true"
          >
            G
          </span>
          <span>Continue with Google</span>
        </button>

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-gray-200" />
          <span className="text-[11px] font-medium text-gray-400">OR WITH EMAIL</span>
          <span className="h-px flex-1 bg-gray-200" />
        </div>

        {/* Segmented Auth Tabs */}
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F4F6] p-1">
          {(['login', 'register', 'forgot'] as AuthTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setAuthError('');
                setAuthNotice('');
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                tab === t
                  ? 'bg-white text-[#111827] shadow-sm'
                  : 'text-gray-600 hover:text-[#111827]'
              }`}
            >
              {t === 'login' ? 'Login' : t === 'register' ? 'Register' : 'Forgot'}
            </button>
          ))}
        </div>

        {authError && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {authError}
          </p>
        )}

        {authNotice && (
          <p role="status" className="mt-4 flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{authNotice}</span>
          </p>
        )}

        {tab === 'login' && (
          <form onSubmit={(e) => void handleEmailLogin(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="auth-login-email" className="block text-sm font-medium text-[#111827]">
                Email
              </label>
              <input
                id="auth-login-email"
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="auth-login-pass" className="block text-sm font-medium text-[#111827]">
                Password
              </label>
              <input
                id="auth-login-pass"
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#7C3AED] px-5 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
            >
              {busy ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        )}

        {tab === 'register' && (
          <form onSubmit={(e) => void handleEmailRegister(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="auth-reg-name" className="block text-sm font-medium text-[#111827]">
                Full Name
              </label>
              <input
                id="auth-reg-name"
                type="text"
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="Riya Verma"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="auth-reg-email" className="block text-sm font-medium text-[#111827]">
                Email
              </label>
              <input
                id="auth-reg-email"
                type="email"
                required
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                placeholder="riya@example.com"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="auth-reg-phone" className="block text-sm font-medium text-[#111827]">
                Mobile Number
              </label>
              <input
                id="auth-reg-phone"
                type="tel"
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                placeholder="9876543210"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="auth-reg-pass" className="block text-sm font-medium text-[#111827]">
                Password (min. 6 characters)
              </label>
              <input
                id="auth-reg-pass"
                type="password"
                required
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                placeholder="Create a password"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#7C3AED] px-5 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
            >
              {busy ? 'Creating account…' : 'Create Account'}
            </button>
          </form>
        )}

        {tab === 'forgot' && (
          <form onSubmit={(e) => void handleForgotSubmit(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="auth-forgot-email" className="block text-sm font-medium text-[#111827]">
                Account Email
              </label>
              <input
                id="auth-forgot-email"
                type="email"
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#111827] px-5 py-3 text-sm font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
            >
              {busy ? 'Sending link…' : 'Send Password Reset Email'}
            </button>
          </form>
        )}

        <p className="mt-5 rounded-xl bg-[#F3F4F6] p-3 text-[11px] leading-relaxed text-gray-600">
          Note: Email/Password sign-in requires enabling the Email/Password provider in Firebase
          Console. External supplier APIs and payment capture remain disabled.
        </p>
      </div>
    </div>
  );
}
