"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { OrderStatus, OrderSummary } from "@food/shared";
import { apiUrl, readResponse, statusLabels } from "../../lib/api";

type AdminOrder = OrderSummary & { items: { name: string; quantity: number }[] };
type AdminRestaurant = {
  id: string;
  name: string;
  slug: string;
  description: string;
  cuisine: string;
  deliveryMinutes: number;
  isActive: boolean;
};
type AdminMenuItem = {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  isAvailable: boolean;
};
type Tab = "orders" | "restaurants" | "menu";

const statuses = Object.keys(statusLabels) as OrderStatus[];
const statusTransitions: Partial<Record<OrderStatus, OrderStatus[]>> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered"],
};

export default function AdminPage() {
  const [accessToken, setAccessToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [connected, setConnected] = useState(false);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [restaurants, setRestaurants] = useState<AdminRestaurant[]>([]);
  const [menuItems, setMenuItems] = useState<AdminMenuItem[]>([]);
  const [tab, setTab] = useState<Tab>("orders");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedRestaurantId, setSelectedRestaurantId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newCuisine, setNewCuisine] = useState("");
  const [newDeliveryMinutes, setNewDeliveryMinutes] = useState("35");
  const [restaurantName, setRestaurantName] = useState("");
  const [restaurantDescription, setRestaurantDescription] = useState("");
  const [restaurantCuisine, setRestaurantCuisine] = useState("");
  const [restaurantDeliveryMinutes, setRestaurantDeliveryMinutes] = useState("");
  const [restaurantActive, setRestaurantActive] = useState(true);
  const [editingItemId, setEditingItemId] = useState("");
  const [editItemName, setEditItemName] = useState("");
  const [editItemDescription, setEditItemDescription] = useState("");
  const [editItemPrice, setEditItemPrice] = useState("");

  async function loadOrders(filter = statusFilter) {
    const query = filter ? `?status=${filter}` : "";
    const response = await fetch(`${apiUrl}/api/v1/admin/orders${query}`, { headers: { authorization: `Bearer ${accessToken}` } });
    setOrders(await readResponse<AdminOrder[]>(response));
  }

  async function loadRestaurants() {
    const response = await fetch(`${apiUrl}/api/v1/admin/restaurants`, { headers: { authorization: `Bearer ${accessToken}` } });
    const data = await readResponse<AdminRestaurant[]>(response);
    setRestaurants(data);
    if (!selectedRestaurantId && data[0]) selectRestaurant(data[0]);
  }

  async function loadMenu(restaurantId = selectedRestaurantId) {
    if (!restaurantId) {
      setMenuItems([]);
      return;
    }
    const response = await fetch(
      `${apiUrl}/api/v1/admin/menu?restaurantId=${encodeURIComponent(restaurantId)}`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    );
    setMenuItems(await readResponse<AdminMenuItem[]>(response));
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const loginResponse = await fetch(`${apiUrl}/api/v1/admin/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const auth = await readResponse<{ accessToken: string; user: { role: string } }>(loginResponse);
      if (auth.user.role !== "admin") throw new Error("This account does not have website admin access.");
      const headers = { authorization: `Bearer ${auth.accessToken}` };
      const [ordersResponse, restaurantsResponse] = await Promise.all([
        fetch(`${apiUrl}/api/v1/admin/orders`, { headers }),
        fetch(`${apiUrl}/api/v1/admin/restaurants`, { headers }),
      ]);
      const [loadedOrders, loadedRestaurants] = await Promise.all([
        readResponse<AdminOrder[]>(ordersResponse),
        readResponse<AdminRestaurant[]>(restaurantsResponse),
      ]);
      setOrders(loadedOrders);
      setRestaurants(loadedRestaurants);
      setAccessToken(auth.accessToken);
      setPassword("");
      setConnected(true);
      if (loadedRestaurants[0]) selectRestaurant(loadedRestaurants[0]);
      setNotice("Connected to the website admin API.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the admin workspace");
    } finally {
      setLoading(false);
    }
  }

  function signOut() {
    setAccessToken("");
    setConnected(false);
    setOrders([]);
    setRestaurants([]);
    setMenuItems([]);
    setPassword("");
  }

  function selectRestaurant(restaurant: AdminRestaurant) {
    setSelectedRestaurantId(restaurant.id);
    setRestaurantName(restaurant.name);
    setRestaurantDescription(restaurant.description);
    setRestaurantCuisine(restaurant.cuisine);
    setRestaurantDeliveryMinutes(String(restaurant.deliveryMinutes));
    setRestaurantActive(restaurant.isActive);
  }

  async function refreshDashboard() {
    setLoading(true);
    setError("");
    try {
      await Promise.all([loadOrders(), loadRestaurants()]);
      setNotice("Dashboard refreshed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh the admin dashboard");
    } finally {
      setLoading(false);
    }
  }

  async function updateOrderStatus(order: AdminOrder, status: OrderStatus) {
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/admin/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ status }),
      });
      await readResponse<{ id: string; status: OrderStatus }>(response);
      await loadOrders();
      setNotice(`Order ${order.id.slice(0, 8)} updated.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update order");
    }
  }

  async function createRestaurant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/admin/restaurants`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          name: newName,
          slug: newSlug,
          description: newDescription,
          cuisine: newCuisine,
          deliveryMinutes: Number(newDeliveryMinutes),
        }),
      });
      const restaurant = await readResponse<AdminRestaurant>(response);
      setRestaurants((current) => [restaurant, ...current]);
      selectRestaurant(restaurant);
      setNewName("");
      setNewSlug("");
      setNewDescription("");
      setNewCuisine("");
      setNewDeliveryMinutes("35");
      setNotice("Restaurant created.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create restaurant");
    } finally {
      setSaving(false);
    }
  }

  async function saveRestaurant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRestaurantId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/admin/restaurants/${selectedRestaurantId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          name: restaurantName,
          description: restaurantDescription,
          cuisine: restaurantCuisine,
          deliveryMinutes: Number(restaurantDeliveryMinutes),
          isActive: restaurantActive,
        }),
      });
      const updated = await readResponse<AdminRestaurant>(response);
      setRestaurants((current) => current.map((item) => item.id === updated.id ? updated : item));
      selectRestaurant(updated);
      setNotice("Restaurant details updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update restaurant");
    } finally {
      setSaving(false);
    }
  }

  async function openMenu(restaurantId = selectedRestaurantId) {
    setLoading(true);
    setError("");
    try {
      await loadMenu(restaurantId);
      setTab("menu");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the restaurant menu");
    } finally {
      setLoading(false);
    }
  }

  function startEditingMenuItem(item: AdminMenuItem) {
    setEditingItemId(item.id);
    setEditItemName(item.name);
    setEditItemDescription(item.description);
    setEditItemPrice(String(item.price));
  }

  async function saveMenuItem(event: FormEvent<HTMLFormElement>, item: AdminMenuItem) {
    event.preventDefault();
    const price = Number(editItemPrice);
    if (editItemName.trim().length < 2 || !Number.isFinite(price) || price <= 0) {
      setError("Enter a valid item name and a price greater than zero.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/admin/menu/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          name: editItemName.trim(),
          description: editItemDescription.trim(),
          price,
        }),
      });
      const updated = await readResponse<AdminMenuItem>(response);
      setMenuItems((current) => current.map((entry) => entry.id === item.id ? updated : entry));
      setEditingItemId("");
      setNotice("Menu item updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update menu item");
    } finally {
      setSaving(false);
    }
  }

  async function toggleMenuAvailability(item: AdminMenuItem) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/admin/menu/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      const updated = await readResponse<AdminMenuItem>(response);
      setMenuItems((current) => current.map((entry) => entry.id === item.id ? updated : entry));
      setNotice(updated.isAvailable ? "Item is available to customers." : "Item is unavailable to customers.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update item availability");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!connected || tab !== "menu" || !selectedRestaurantId) return;
    void loadMenu().catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : "Could not load the restaurant menu"),
    );
  }, [connected, tab, selectedRestaurantId]);

  useEffect(() => {
    if (!connected || tab !== "orders") return;
    void loadOrders(statusFilter).catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : "Could not load orders"),
    );
  }, [connected, tab, statusFilter]);

  return <main className="admin-page">
    <header className="topbar"><a className="brand" href="/">bite<span>dash</span><i>.</i></a><a href="/">← Customer website</a></header>
    <section className="admin-content">
      <p className="eyebrow">WEBSITE ADMIN WORKSPACE</p><h1>Manage the food service</h1><p className="subhead">Review orders, manage restaurants, and update customer-facing menus.</p>
      {connected ? <div className="admin-key-form">
        <span>Signed in as {email}</span><button type="button" className="button primary" onClick={signOut}>Sign out</button>
      </div> : <form className="admin-key-form" onSubmit={connect}>
        <label htmlFor="admin-email">Admin email</label>
        <input id="admin-email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} placeholder="Admin email" />
        <label htmlFor="admin-password">Password</label>
        <input id="admin-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={128} placeholder="Admin password" />
        <button className="button primary" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button>
      </form>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice success-notice" role="status">{notice}</p>}

      {connected && <>
        <div className="admin-tabs">
          {(["orders", "restaurants", "menu"] as const).map((value) => (
            <button type="button" className={`admin-tab ${tab === value ? "active" : ""}`} key={value} onClick={() => setTab(value)}>
              {value === "orders" ? "Orders" : value === "restaurants" ? "Restaurants" : "Menu"}
            </button>
          ))}
          <button type="button" className="text-button admin-refresh" onClick={() => void refreshDashboard()} disabled={loading}>↻ Refresh dashboard</button>
        </div>

        {tab === "orders" && <>
          <div className="orders-heading"><h2>Recent orders</h2><label className="status-filter">Filter
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {statuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
            </select>
          </label></div>
          {orders.length === 0 && <p className="notice">No orders match this filter.</p>}
          {orders.map((order) => {
            const allowed = statusTransitions[order.status] ?? [];
            return <article className="order-row" key={order.id}>
              <div><code>{order.id.slice(0, 8)}</code><strong>{order.customerName}</strong><span>{order.customerPhone}</span><small>{order.deliveryAddress}</small>
                <small>{order.items?.map((item) => `${item.name} × ${item.quantity}`).join(" · ")}</small></div>
              <span>{new Date(order.createdAt).toLocaleString()}</span>
              <b>৳{order.total.toFixed(2)}</b>
              <select aria-label={`Update status for order ${order.id}`} value={order.status} onChange={(event) => void updateOrderStatus(order, event.target.value as OrderStatus)}>
                <option value={order.status}>{statusLabels[order.status]}</option>
                {allowed.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
              </select>
            </article>;
          })}
        </>}

        {tab === "restaurants" && <div className="management-grid">
          <section className="management-card">
            <h2>Restaurants · {restaurants.length}</h2>
            <div className="restaurant-admin-list">
              {restaurants.map((restaurant) => <button type="button" className={`restaurant-admin-option ${selectedRestaurantId === restaurant.id ? "selected" : ""}`} key={restaurant.id} onClick={() => selectRestaurant(restaurant)}>
                <strong>{restaurant.name}</strong><span>{restaurant.cuisine} · {restaurant.isActive ? "Active" : "Inactive"}</span>
              </button>)}
            </div>
            {selectedRestaurantId && <form className="management-form" onSubmit={saveRestaurant}>
              <h3>Edit selected restaurant</h3>
              <label>Name<input value={restaurantName} onChange={(event) => setRestaurantName(event.target.value)} minLength={2} maxLength={140} required /></label>
              <label>Cuisine<input value={restaurantCuisine} onChange={(event) => setRestaurantCuisine(event.target.value)} minLength={2} maxLength={80} required /></label>
              <label>Description<textarea value={restaurantDescription} onChange={(event) => setRestaurantDescription(event.target.value)} maxLength={2000} /></label>
              <label>Delivery time (minutes)<input type="number" value={restaurantDeliveryMinutes} onChange={(event) => setRestaurantDeliveryMinutes(event.target.value)} min={5} max={240} required /></label>
              <label className="checkbox-label"><input type="checkbox" checked={restaurantActive} onChange={(event) => setRestaurantActive(event.target.checked)} /> Visible in customer storefront</label>
              <button className="button primary" disabled={saving}>{saving ? "Saving…" : "Save restaurant"}</button>
              <button className="text-button" type="button" onClick={() => void openMenu()}>Manage this restaurant&apos;s menu →</button>
            </form>}
          </section>
          <section className="management-card">
            <h2>Add restaurant</h2>
            <form className="management-form" onSubmit={createRestaurant}>
              <label>Name<input value={newName} onChange={(event) => setNewName(event.target.value)} minLength={2} maxLength={140} required /></label>
              <label>URL slug<input value={newSlug} onChange={(event) => setNewSlug(event.target.value)} minLength={2} maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required placeholder="example-kitchen" /></label>
              <label>Cuisine<input value={newCuisine} onChange={(event) => setNewCuisine(event.target.value)} minLength={2} maxLength={80} required /></label>
              <label>Description<textarea value={newDescription} onChange={(event) => setNewDescription(event.target.value)} maxLength={2000} /></label>
              <label>Delivery time (minutes)<input type="number" value={newDeliveryMinutes} onChange={(event) => setNewDeliveryMinutes(event.target.value)} min={5} max={240} required /></label>
              <button className="button primary" disabled={saving}>{saving ? "Creating…" : "Create restaurant"}</button>
            </form>
          </section>
        </div>}

        {tab === "menu" && <section className="management-card menu-management">
          <div className="section-heading">
            <div><h2>Menu management</h2><p>Update item names, descriptions, prices, and availability.</p></div>
            <label className="status-filter">Restaurant
              <select value={selectedRestaurantId} onChange={(event) => {
                const next = restaurants.find((item) => item.id === event.target.value);
                if (next) selectRestaurant(next);
              }}>
                {restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
              </select>
            </label>
          </div>
          {menuItems.length === 0 && <p className="notice">No menu items found for this restaurant.</p>}
          <div className="admin-menu-list">{menuItems.map((item) => <article className="admin-menu-item" key={item.id}>
            {editingItemId === item.id ? <form className="admin-menu-edit" onSubmit={(event) => void saveMenuItem(event, item)}>
              <label>Item name<input value={editItemName} onChange={(event) => setEditItemName(event.target.value)} minLength={2} maxLength={140} required /></label>
              <label>Description<textarea value={editItemDescription} onChange={(event) => setEditItemDescription(event.target.value)} maxLength={1000} /></label>
              <label>Price (৳)<input type="number" value={editItemPrice} onChange={(event) => setEditItemPrice(event.target.value)} min={0.01} max={999999.99} step="0.01" required /></label>
              <div className="admin-menu-actions"><button className="button primary" disabled={saving}>Save item</button><button type="button" className="text-button" onClick={() => setEditingItemId("")}>Cancel</button></div>
            </form> : <>
              <div><strong>{item.name}</strong><p>{item.description || "No description"}</p><small>৳{item.price.toFixed(2)} · {item.isAvailable ? "Available" : "Unavailable"}</small></div>
              <div className="admin-menu-actions">
                <button className="text-button" onClick={() => startEditingMenuItem(item)}>Edit</button>
                <button className="text-button" onClick={() => void toggleMenuAvailability(item)} disabled={saving}>{item.isAvailable ? "Mark unavailable" : "Make available"}</button>
              </div>
            </>}
          </article>)}</div>
        </section>}
      </>}
    </section>
  </main>;
}
