import { Link, NavLink, Route, Routes } from 'react-router-dom';
import { RequireRole, useAuth } from './auth';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { AdminPage } from './pages/AdminPage';
import { MerchantPage } from './pages/HomePages';
import { CatalogPage } from './pages/CatalogPage';
import { ProductPage } from './pages/ProductPage';

export default function App() {
  const { user, logout } = useAuth();
  return (
    <>
      <header>
        <Link to="/" className="brand">MarketNest</Link>
        <nav>
          <NavLink to="/">Shop</NavLink>
          {user?.role === 'merchant' && <NavLink to="/merchant">My store</NavLink>}
          {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
        </nav>
        <div className="who">
          {user ? (
            <><span>{user.email}</span><button className="small secondary" onClick={logout}>Sign out</button></>
          ) : (
            <><NavLink to="/login">Sign in</NavLink><NavLink to="/register">Register</NavLink></>
          )}
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/stores/:slug" element={<CatalogPage />} />
          <Route path="/products/:id" element={<ProductPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/merchant" element={<RequireRole roles={['merchant']}><MerchantPage /></RequireRole>} />
          <Route path="/admin" element={<RequireRole roles={['admin']}><AdminPage /></RequireRole>} />
          <Route path="*" element={<p>Page not found. <Link to="/">Go home</Link></p>} />
        </Routes>
      </main>
    </>
  );
}
