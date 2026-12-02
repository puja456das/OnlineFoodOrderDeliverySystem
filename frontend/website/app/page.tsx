"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AuthResponse, CreateOrderInput, Restaurant } from "@food/shared";
import { apiUrl, createIdempotencyKey, readResponse, statusLabels } from "../lib/api";

type OrderStatus = keyof typeof statusLabels;
const taka = (value: number) => `৳${value.toFixed(0)}`;

export default function HomePage() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [deliveryFee, setDeliveryFee] = useState(60);
  const [trackingToken, setTrackingToken] = useState("");
  const [trackingStatus, setTrackingStatus] = useState<OrderStatus | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState("");
  const [showTracking, setShowTracking] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupPhone, setSignupPhone] = useState("");
  const [registeredPhone, setRegisteredPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [phoneVerificationToken, setPhoneVerificationToken] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authLoading, setAuthLoading] = useState(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    Promise.all([
      fetch(`${apiUrl}/api/v1/restaurants`).then((response) => readResponse<Restaurant[]>(response)),
      fetch(`${apiUrl}/api/v1/config`).then((response) => readResponse<{ deliveryFee: number }>(response)),
    ])
      .then(([data, config]) => {
        setRestaurants(data);
        setSelectedId(data[0]?.id ?? "");
        setDeliveryFee(config.deliveryFee);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load restaurants"))
      .finally(() => setLoading(false));
  }, []);

  async function refreshTracking() {
    if (!orderId || !trackingToken) return;
    setTrackingLoading(true);
    try {
      const response = await fetch(`${apiUrl}/api/v1/orders/${orderId}/tracking`, {
        headers: { "x-order-token": trackingToken, "cache-control": "no-cache" },
        cache: "no-store",
      });
      const result = await readResponse<{ status: OrderStatus }>(response);
      setTrackingStatus(result.status);
      setTrackingError("");
    } catch (cause) {
      setTrackingError(cause instanceof Error ? cause.message : "Could not refresh order tracking");
    } finally {
      setTrackingLoading(false);
    }
  }

  useEffect(() => {
    if (!showTracking || !orderId || !trackingToken) return;
    void refreshTracking();
    const timer = window.setInterval(() => void refreshTracking(), 15_000);
    return () => window.clearInterval(timer);
  }, [showTracking, orderId, trackingToken]);

  const restaurant = restaurants.find((item) => item.id === selectedId);
  const cartItems = useMemo(
    () =>
      (restaurant?.menuItems ?? [])
        .filter((item) => (quantities[item.id] ?? 0) > 0)
        .map((item) => ({ ...item, quantity: quantities[item.id] })),
    [quantities, restaurant],
  );
  const subtotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  function changeQuantity(itemId: string, delta: number) {
    setQuantities((current) => {
      const quantity = Math.max(0, (current[itemId] ?? 0) + delta);
      return { ...current, [itemId]: quantity };
    });
  }

  async function submitOrder(formData: FormData) {
    if (!restaurant || cartItems.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      const payload: CreateOrderInput = {
        restaurantId: restaurant.id,
        customerName: String(formData.get("name") ?? ""),
        customerPhone: String(formData.get("phone") ?? ""),
        deliveryAddress: String(formData.get("address") ?? ""),
        items: cartItems.map((item) => ({ menuItemId: item.id, quantity: item.quantity })),
      };
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) {
        attempt.current = { fingerprint, key: createIdempotencyKey() };
      }
      const response = await fetch(`${apiUrl}/api/v1/orders`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": attempt.current.key,
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const result = await readResponse<{ id: string; trackingToken: string; status: OrderStatus }>(response);
      setOrderId(result.id);
      setTrackingToken(result.trackingToken);
      setTrackingStatus(result.status);
      setShowTracking(false);
      attempt.current = null;
      setQuantities({});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not place order");
    } finally {
      setSubmitting(false);
    }
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authMode === "register" && !phoneVerificationToken) {
      setError("Verify your mobile number before creating an account.");
      return;
    }
    setAuthLoading(true);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/${authMode === "register" ? "register" : "login"}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          authMode === "register"
            ? {
                name: customerName.trim(),
                email: email.trim(),
                password,
                phone: signupPhone.trim(),
                phoneVerificationToken,
              }
            : { email: email.trim(), password },
        ),
      });
      const result = await readResponse<AuthResponse>(response);
      setAccessToken(result.accessToken);
      setCustomerName(result.user.name);
      setRegisteredPhone(result.user.phone ?? "");
      setPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in");
    } finally {
      setAuthLoading(false);
    }
  }

  async function sendPhoneOtp() {
    setAuthLoading(true);
    setError("");
    setPhoneVerificationToken("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/otp/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: signupPhone.trim() }),
      });
      await readResponse<{ message: string }>(response);
      setOtpSent(true);
      setOtpCode("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the verification code");
    } finally {
      setAuthLoading(false);
    }
  }

  async function verifyPhoneOtp() {
    setAuthLoading(true);
    setError("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/otp/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: signupPhone.trim(), code: otpCode.trim() }),
      });
      const result = await readResponse<{ verificationToken: string }>(response);
      setPhoneVerificationToken(result.verificationToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify the code");
    } finally {
      setAuthLoading(false);
    }
  }

  function signOut() {
    setAccessToken("");
    setPassword("");
  }

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="/">bite<span>dash</span><i>.</i></a>
        <nav><a href="#menu">Explore menu</a><a href="/admin">Restaurant / Admin</a>
          {accessToken ? <button className="text-button" type="button" onClick={signOut}>Sign out</button> : <a href="#checkout">Sign in</a>}
        </nav>
        <a className="cart-link" href="#checkout">Your bag <b>{cartItems.reduce((sum, item) => sum + item.quantity, 0)}</b></a>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">GOOD FOOD, GOOD MOOD</p>
          <h1>Your next<br />great meal <em>awaits.</em></h1>
          <p className="subhead">Hot, fresh favorites from the kitchens around you. Delivered with care.</p>
          <a className="button primary" href="#menu">Find your food <span>↘</span></a>
          <div className="hero-note"><span>✦</span> Freshly made · Right to your door</div>
        </div>
        <div className="hero-art" aria-label="Illustration of a burger and fries">
          <div className="orbit orbit-one"></div><div className="orbit orbit-two"></div>
          <div className="food-plate"><span className="food-emoji">🍔</span></div>
          <div className="floating-tag">Made fresh<br /><b>just for you</b></div>
          <div className="floating-fries">🍟</div>
        </div>
      </section>

      <section className="menu-section" id="menu">
        <div className="section-heading">
          <div><p className="eyebrow">THE GOOD STUFF</p><h2>Find your new favorite</h2></div>
          {restaurants.length > 1 && <label className="restaurant-picker">Choose a kitchen
            <select value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setQuantities({}); }}>
              {restaurants.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
        </div>
        {loading && <p className="notice">Loading today&apos;s menu…</p>}
        {error && <p className="notice error" role="alert">{error}</p>}
        {!loading && restaurants.length === 0 && !error && <p className="notice">No restaurants are open yet. Please check back soon.</p>}
        {restaurant && <>
          <div className="restaurant-banner">
            <div className="restaurant-mark">DB</div><div><h3>{restaurant.name}</h3><p>{restaurant.cuisine} <span>·</span> {restaurant.deliveryMinutes} min delivery</p></div>
            <span className="open-pill">● OPEN</span>
          </div>
          <div className="menu-grid">
            {restaurant.menuItems.map((item, index) => (
              <article className="menu-card" key={item.id}>
                <div className={`dish-visual dish-${index % 4}`}><span>{["🍔", "🍗", "🍟", "🥤"][index % 4]}</span><small>FRESH PICK</small></div>
                <div className="dish-info"><div><h3>{item.name}</h3><p>{item.description}</p></div><b className="price">{taka(item.price)}</b></div>
                <button className="add-button" onClick={() => changeQuantity(item.id, 1)} aria-label={`Add ${item.name}`}>+ Add to bag</button>
                {(quantities[item.id] ?? 0) > 0 && <span className="quantity-badge">×{quantities[item.id]}</span>}
              </article>
            ))}
          </div>
        </>}
      </section>

      <section className="checkout-section" id="checkout">
        <div><p className="eyebrow">YOUR ORDER</p><h2>Ready when you are.</h2><p className="checkout-sub">Cash on delivery · Delivery fee ৳60</p></div>
        <div className="checkout-card">
          {orderId ? <div className="success-panel"><span>✓</span><h3>Order received!</h3><p>Order ID: <code>{orderId}</code></p><p>Your kitchen is getting started.</p>
            <button className="button primary order-button" onClick={() => { setShowTracking((current) => !current); setTrackingError(""); }}>
              {showTracking ? "Hide order status" : "Track my order"}
            </button>
            {showTracking && <div className="tracking-panel">
              <strong>{trackingStatus ? statusLabels[trackingStatus] : "Checking order status…"}</strong>
              <p>Status refreshes automatically while this panel is open.</p>
              {trackingLoading && <p className="notice">Refreshing…</p>}
              {trackingError && <p className="notice error" role="alert">{trackingError}</p>}
              <button className="text-button" onClick={() => void refreshTracking()} disabled={trackingLoading}>Refresh now</button>
            </div>}
            <button className="text-button" onClick={() => { setOrderId(""); setTrackingToken(""); setTrackingStatus(null); setShowTracking(false); }}>Place another order</button></div> :
            !accessToken ? <div>
              <p className="empty-cart">{authMode === "login" ? "Sign in to place your order." : "Create a customer account to continue."}</p>
              <form className="form-grid" onSubmit={authenticate}>
                {authMode === "register" && <>
                  <input required minLength={2} maxLength={100} value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Your name" autoComplete="name" />
                  <input required type="tel" maxLength={24} value={signupPhone} onChange={(event) => { setSignupPhone(event.target.value); setPhoneVerificationToken(""); setOtpSent(false); }} placeholder="Mobile number (+880 or international format)" autoComplete="tel" />
                  <button className="text-button" type="button" onClick={() => void sendPhoneOtp()} disabled={authLoading || signupPhone.trim().length < 7}>
                    {otpSent ? "Resend SMS code" : "Send SMS code"}
                  </button>
                  {otpSent && <>
                    <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value)} placeholder="6-digit SMS code" autoComplete="one-time-code" />
                    <button className="text-button" type="button" onClick={() => void verifyPhoneOtp()} disabled={authLoading || otpCode.length !== 6}>
                      {phoneVerificationToken ? "Phone verified" : "Verify phone"}
                    </button>
                  </>}
                </>}
                <input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email address" autoComplete="email" />
                <input required type="password" minLength={authMode === "register" ? 12 : 1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={authMode === "register" ? "Password (12+ characters)" : "Password"} autoComplete={authMode === "register" ? "new-password" : "current-password"} />
                <button className="button primary order-button" disabled={authLoading || (authMode === "register" && !phoneVerificationToken)}>{authLoading ? "Please wait…" : authMode === "login" ? "Sign in" : phoneVerificationToken ? "Create account" : "Verify phone to continue"}</button>
                <button className="text-button" type="button" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setPhoneVerificationToken(""); setOtpSent(false); setOtpCode(""); }}>
                  {authMode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}
                </button>
              </form>
              {error && <p className="form-error" role="alert">{error}</p>}
            </div> : <form action={submitOrder}>
              {cartItems.length === 0 ? <p className="empty-cart">Add something delicious from the menu to get started.</p> :
                <div className="cart-lines">{cartItems.map((item) => <div className="cart-line" key={item.id}><span>{item.name} × {item.quantity}</span><b>{taka(item.price * item.quantity)}</b><button type="button" onClick={() => changeQuantity(item.id, -1)} aria-label={`Remove one ${item.name}`}>−</button></div>)}</div>}
              <div className="total-line"><span>Subtotal + delivery ({taka(deliveryFee)})</span><strong>{taka(subtotal + (cartItems.length ? deliveryFee : 0))}</strong></div>
              <div className="form-grid"><input required minLength={2} name="name" placeholder="Your name" defaultValue={customerName} /><input required minLength={7} name="phone" placeholder="Phone number" defaultValue={registeredPhone} /><textarea required minLength={8} name="address" placeholder="Delivery address" /></div>
              <button className="button primary order-button" disabled={!cartItems.length || submitting}>{submitting ? "Placing order…" : "Place order · Cash on delivery"}</button>
              {error && <p className="form-error" role="alert">{error}</p>}
            </form>}
        </div>
      </section>
      <footer><a className="brand" href="/">bite<span>dash</span><i>.</i></a><p>Good food has a way of bringing us together.</p><a href="/admin">Owner & admin login →</a></footer>
    </main>
  );
}
