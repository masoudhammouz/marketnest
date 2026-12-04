import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { homeFor, useAuth } from '../auth';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = await login(email, password);
      navigate(from ?? homeFor(user.role), { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>Sign in</h1>
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="muted">No account? <Link to="/register">Create one</Link></p>
    </form>
  );
}

export function RegisterPage() {
  const { registerCustomer, registerMerchant } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState<'customer' | 'merchant'>('customer');
  const [form, setForm] = useState({ fullName: '', email: '', password: '', storeName: '', currency: 'USD' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { fullName, email, password, storeName, currency } = form;
      const user = kind === 'merchant'
        ? await registerMerchant({ fullName, email, password, storeName, currency })
        : await registerCustomer({ fullName, email, password });
      navigate(homeFor(user.role), { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>Create an account</h1>
      <div className="tabs">
        <button type="button" className={kind === 'customer' ? 'active' : ''} onClick={() => setKind('customer')}>I want to shop</button>
        <button type="button" className={kind === 'merchant' ? 'active' : ''} onClick={() => setKind('merchant')}>I want to sell</button>
      </div>
      <label>Full name<input value={form.fullName} onChange={set('fullName')} required minLength={2} /></label>
      <label>Email<input type="email" value={form.email} onChange={set('email')} required /></label>
      <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={8} /></label>
      {kind === 'merchant' && (
        <>
          <label>Store name<input value={form.storeName} onChange={set('storeName')} required minLength={2} /></label>
          <label>Currency
            <select value={form.currency} onChange={set('currency')}>
              {['USD', 'ILS', 'JOD', 'EUR'].map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Creating…' : kind === 'merchant' ? 'Open my store' : 'Create account'}</button>
      <p className="muted">Already registered? <Link to="/login">Sign in</Link></p>
    </form>
  );
}
