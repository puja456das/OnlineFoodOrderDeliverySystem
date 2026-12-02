import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as SecureStore from "expo-secure-store";

type OrderStatus = "placed" | "confirmed" | "preparing" | "out_for_delivery" | "delivered" | "cancelled";
type OwnerOrder = {
  id: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  items: { name: string; quantity: number }[];
};
type MenuCategory = { id: string; name: string; sortOrder: number };
type OwnerMenuItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  isAvailable: boolean;
};
type Tab = "orders" | "menu";
type OrderFilter = "all" | OrderStatus;

const API_URL = process.env.EXPO_PUBLIC_OWNER_API_URL ?? "http://10.0.2.2:4102";
const statusNames: Record<OrderStatus, string> = {
  placed: "New order",
  confirmed: "Accepted",
  preparing: "Preparing",
  out_for_delivery: "On the way",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
const nextStatus: Partial<Record<OrderStatus, OrderStatus>> = {
  placed: "confirmed",
  confirmed: "preparing",
  preparing: "out_for_delivery",
  out_for_delivery: "delivered",
};
const filters: OrderFilter[] = ["all", "placed", "confirmed", "preparing", "out_for_delivery", "delivered", "cancelled"];

async function readResponse<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result.error === "string" ? result.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return result as T;
}

export default function App() {
  const [accessToken, setAccessToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authRestoring, setAuthRestoring] = useState(true);
  const [orders, setOrders] = useState<OwnerOrder[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<OwnerMenuItem[]>([]);
  const [tab, setTab] = useState<Tab>("orders");
  const [filter, setFilter] = useState<OrderFilter>("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [itemName, setItemName] = useState("");
  const [itemDescription, setItemDescription] = useState("");
  const [itemPrice, setItemPrice] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [editingItem, setEditingItem] = useState("");
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editCategory, setEditCategory] = useState("");

  async function loadDashboard(token = accessToken, selectedFilter = filter) {
    if (!token) {
      setError("Sign in with your restaurant owner account.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const query = selectedFilter === "all" ? "" : `?status=${selectedFilter}`;
      const headers = { authorization: `Bearer ${token}` };
      const [orderResponse, categoryResponse, menuResponse] = await Promise.all([
        fetch(`${API_URL}/api/v1/owner/orders${query}`, { headers }),
        fetch(`${API_URL}/api/v1/owner/categories`, { headers }),
        fetch(`${API_URL}/api/v1/owner/menu`, { headers }),
      ]);
      const [loadedOrders, loadedCategories, loadedMenu] = await Promise.all([
        readResponse<OwnerOrder[]>(orderResponse),
        readResponse<MenuCategory[]>(categoryResponse),
        readResponse<OwnerMenuItem[]>(menuResponse),
      ]);
      setOrders(loadedOrders);
      setCategories(loadedCategories);
      setMenuItems(loadedMenu);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to the restaurant service");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const token = await SecureStore.getItemAsync("owner.accessToken");
        if (!token) return;
        const response = await fetch(`${API_URL}/api/v1/auth/me`, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (response.ok && active) {
          setAccessToken(token);
          await loadDashboard(token);
        } else if (response.status === 401 || response.status === 403) {
          await SecureStore.deleteItemAsync("owner.accessToken");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not restore your sign-in");
      } finally {
        if (active) setAuthRestoring(false);
      }
    }
    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  async function signIn() {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const result = await readResponse<{ accessToken: string; user: { role: string } }>(response);
      if (result.user.role !== "owner") throw new Error("This account does not have restaurant owner access.");
      await SecureStore.setItemAsync("owner.accessToken", result.accessToken);
      setAccessToken(result.accessToken);
      setPassword("");
      await loadDashboard(result.accessToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in");
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    await SecureStore.deleteItemAsync("owner.accessToken");
    setAccessToken("");
    setOrders([]);
    setCategories([]);
    setMenuItems([]);
    setPassword("");
  }

  async function updateOrder(order: OwnerOrder, status: OrderStatus) {
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/owner/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ status }),
      });
      await readResponse<{ id: string; status: OrderStatus }>(response);
      setNotice(`Order ${order.id.slice(0, 8)} updated.`);
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update order");
    }
  }

  async function createCategory() {
    const name = categoryName.trim();
    if (name.length < 2) {
      setError("Category name must contain at least 2 characters.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/owner/categories`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ name, sortOrder: categories.length }),
      });
      const category = await readResponse<MenuCategory>(response);
      setCategories((current) => [...current, category].sort((a, b) => a.sortOrder - b.sortOrder));
      setSelectedCategory(category.id);
      setCategoryName("");
      setNotice("Category created.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create category");
    } finally {
      setSaving(false);
    }
  }

  async function createMenuItem() {
    const price = Number(itemPrice);
    if (itemName.trim().length < 2 || !selectedCategory || !Number.isFinite(price) || price <= 0) {
      setError("Enter a name, choose a category, and enter a price greater than zero.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/owner/menu`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          name: itemName.trim(),
          description: itemDescription.trim(),
          price,
          categoryId: selectedCategory,
          isAvailable: true,
        }),
      });
      const item = await readResponse<OwnerMenuItem>(response);
      setMenuItems((current) => [item, ...current]);
      setItemName("");
      setItemDescription("");
      setItemPrice("");
      setNotice("Menu item added.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create menu item");
    } finally {
      setSaving(false);
    }
  }

  function startEditing(item: OwnerMenuItem) {
    setEditingItem(item.id);
    setEditName(item.name);
    setEditDescription(item.description);
    setEditPrice(String(item.price));
    setEditCategory(item.categoryId);
  }

  async function saveMenuItem(item: OwnerMenuItem) {
    const price = Number(editPrice);
    if (editName.trim().length < 2 || !editCategory || !Number.isFinite(price) || price <= 0) {
      setError("Enter a valid item name, category, and positive price.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/owner/menu/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDescription.trim(),
          price,
          categoryId: editCategory,
        }),
      });
      const updated = await readResponse<OwnerMenuItem>(response);
      setMenuItems((current) => current.map((entry) => entry.id === item.id ? updated : entry));
      setEditingItem("");
      setNotice("Menu item updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update menu item");
    } finally {
      setSaving(false);
    }
  }

  async function toggleAvailability(item: OwnerMenuItem) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/api/v1/owner/menu/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      const updated = await readResponse<OwnerMenuItem>(response);
      setMenuItems((current) => current.map((entry) => entry.id === item.id ? updated : entry));
      setNotice(updated.isAvailable ? "Item is available to customers." : "Item is now unavailable.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update item availability");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.brand}>bite<Text style={styles.green}>dash</Text><Text style={styles.dot}>.</Text></Text>
        <Text style={styles.ownerTag}>RESTAURANT</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <Text style={styles.eyebrow}>YOUR KITCHEN, IN SYNC</Text>
          <Text style={styles.title}>Restaurant workspace</Text>
          <Text style={styles.subtitle}>Manage orders, categories, and your customer-facing menu.</Text>
        </View>

        {!accessToken ? <>
          <Text style={styles.sectionTitle}>Owner sign in</Text>
          <Text style={styles.help}>Sign in with the owner email and password configured for this restaurant.</Text>
          <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email address" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254} />
          <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry maxLength={128} />
          <Pressable style={[styles.button, (loading || authRestoring) && styles.disabled]} onPress={() => void signIn()} disabled={loading || authRestoring}>
            {loading || authRestoring ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Sign in</Text>}
          </Pressable>
        </> : <Pressable style={styles.outlineButton} onPress={() => void signOut()}><Text style={styles.outlineText}>Sign out</Text></Pressable>}
        {!!error && <Text style={styles.error}>{error}</Text>}
        {!!notice && <Text style={styles.notice}>{notice}</Text>}

        {accessToken && <>
        <View style={styles.tabs}>
          {(["orders", "menu"] as const).map((value) => (
            <Pressable key={value} onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.activeTab]}>
              <Text style={[styles.tabText, tab === value && styles.activeTabText]}>{value === "orders" ? "Orders" : "Menu management"}</Text>
            </Pressable>
          ))}
          <Pressable style={styles.refreshButton} onPress={() => void loadDashboard()} disabled={loading}>
            <Text style={styles.refresh}>↻ Refresh</Text>
          </Pressable>
        </View>

        {tab === "orders" ? (
          <>
            <Text style={styles.sectionTitle}>Incoming orders</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
              {filters.map((value) => (
                <Pressable key={value} onPress={() => { setFilter(value); void loadDashboard(accessToken, value); }} style={[styles.filter, filter === value && styles.filterSelected]}>
                  <Text style={[styles.filterText, filter === value && styles.filterTextSelected]}>{value === "all" ? "All" : statusNames[value]}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {orders.length === 0 && !loading && <View style={styles.empty}><Text style={styles.emptyTitle}>No orders to show</Text><Text style={styles.help}>New customer orders will appear here.</Text></View>}
            {orders.map((order) => {
              const next = nextStatus[order.status];
              return (
                <View style={styles.orderCard} key={order.id}>
                  <View style={styles.orderTop}>
                    <View><Text style={styles.orderNumber}>ORDER #{order.id.slice(0, 8).toUpperCase()}</Text><Text style={styles.customer}>{order.customerName}</Text></View>
                    <Text style={styles.total}>৳{order.total.toFixed(0)}</Text>
                  </View>
                  <Text style={styles.status}>{statusNames[order.status]}</Text>
                  <Text style={styles.detail}>{order.items.map((item) => `${item.name} × ${item.quantity}`).join(" · ")}</Text>
                  <Text style={styles.detail}>{order.customerPhone}</Text>
                  <Text style={styles.detail}>{order.deliveryAddress}</Text>
                  <Text style={styles.time}>{new Date(order.createdAt).toLocaleString()}</Text>
                  {next && <Pressable style={styles.advanceButton} onPress={() => void updateOrder(order, next)} disabled={saving}>
                    <Text style={styles.advanceText}>{statusNames[next]} →</Text>
                  </Pressable>}
                  {["placed", "confirmed", "preparing"].includes(order.status) && <Pressable style={styles.cancelButton} onPress={() => void updateOrder(order, "cancelled")} disabled={saving}>
                    <Text style={styles.cancelText}>Cancel order</Text>
                  </Pressable>}
                </View>
              );
            })}
          </>
        ) : (
          <>
            <Text style={styles.sectionTitle}>Menu categories</Text>
            <View style={styles.inlineForm}>
              <TextInput style={[styles.input, styles.flexInput]} value={categoryName} onChangeText={setCategoryName} placeholder="New category name" maxLength={100} />
              <Pressable style={styles.smallButton} onPress={() => void createCategory()} disabled={saving}><Text style={styles.buttonText}>Add</Text></Pressable>
            </View>
            {categories.length === 0 && <Text style={styles.help}>Create a category before adding menu items.</Text>}

            <Text style={[styles.sectionTitle, styles.sectionGap]}>Add a menu item</Text>
            <TextInput style={styles.input} value={itemName} onChangeText={setItemName} placeholder="Item name" maxLength={140} />
            <TextInput style={styles.input} value={itemDescription} onChangeText={setItemDescription} placeholder="Description (optional)" maxLength={1000} />
            <TextInput style={styles.input} value={itemPrice} onChangeText={setItemPrice} placeholder="Price in ৳" keyboardType="decimal-pad" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
              {categories.map((category) => (
                <Pressable key={category.id} onPress={() => setSelectedCategory(category.id)} style={[styles.filter, selectedCategory === category.id && styles.filterSelected]}>
                  <Text style={[styles.filterText, selectedCategory === category.id && styles.filterTextSelected]}>{category.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable style={[styles.button, styles.addMenuButton]} onPress={() => void createMenuItem()} disabled={saving || categories.length === 0}>
              <Text style={styles.buttonText}>Add item to menu</Text>
            </Pressable>

            <Text style={[styles.sectionTitle, styles.sectionGap]}>Current menu · {menuItems.length}</Text>
            {menuItems.map((item) => (
              <View style={styles.menuCard} key={item.id}>
                {editingItem === item.id ? (
                  <>
                    <TextInput style={styles.input} value={editName} onChangeText={setEditName} placeholder="Item name" maxLength={140} />
                    <TextInput style={styles.input} value={editDescription} onChangeText={setEditDescription} placeholder="Description" maxLength={1000} />
                    <TextInput style={styles.input} value={editPrice} onChangeText={setEditPrice} placeholder="Price" keyboardType="decimal-pad" />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
                      {categories.map((category) => (
                        <Pressable key={category.id} onPress={() => setEditCategory(category.id)} style={[styles.filter, editCategory === category.id && styles.filterSelected]}>
                          <Text style={[styles.filterText, editCategory === category.id && styles.filterTextSelected]}>{category.name}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <View style={styles.actionRow}>
                      <Pressable style={styles.smallButton} onPress={() => void saveMenuItem(item)} disabled={saving}><Text style={styles.buttonText}>Save changes</Text></Pressable>
                      <Pressable style={styles.outlineButton} onPress={() => setEditingItem("")}><Text style={styles.outlineText}>Discard</Text></Pressable>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.orderTop}>
                      <View style={styles.flexInput}><Text style={styles.menuName}>{item.name}</Text><Text style={styles.detail}>{categories.find((category) => category.id === item.categoryId)?.name ?? "Category"}</Text></View>
                      <Text style={styles.total}>৳{item.price.toFixed(2)}</Text>
                    </View>
                    {!!item.description && <Text style={styles.detail}>{item.description}</Text>}
                    <Text style={[styles.status, !item.isAvailable && styles.unavailable]}>{item.isAvailable ? "Available to customers" : "Unavailable"}</Text>
                    <View style={styles.actionRow}>
                      <Pressable style={styles.outlineButton} onPress={() => startEditing(item)}><Text style={styles.outlineText}>Edit details</Text></Pressable>
                      <Pressable style={styles.smallButton} onPress={() => void toggleAvailability(item)} disabled={saving}><Text style={styles.buttonText}>{item.isAvailable ? "Mark unavailable" : "Make available"}</Text></Pressable>
                    </View>
                  </>
                )}
              </View>
            ))}
          </>
        )}
        </>}
      </ScrollView>
      <View style={styles.footer}><Text style={styles.footerText}>Every order is a chance to delight.</Text></View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f8f8f3" },
  header: { height: 58, paddingHorizontal: 21, borderBottomWidth: 1, borderBottomColor: "#e5e8df", flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff" },
  brand: { fontSize: 23, fontWeight: "900", color: "#1d2521", letterSpacing: -1.3 },
  green: { color: "#214c3a" }, dot: { color: "#e59961" },
  ownerTag: { color: "#71806f", fontSize: 9, letterSpacing: 1.4, fontWeight: "800" },
  content: { padding: 20, paddingBottom: 35 },
  hero: { padding: 22, backgroundColor: "#eaf0e4", borderRadius: 8, marginBottom: 24 },
  eyebrow: { color: "#71806f", fontSize: 9, letterSpacing: 1.4, fontWeight: "800", marginBottom: 8 },
  title: { color: "#1d2521", fontWeight: "800", fontSize: 29, letterSpacing: -1.2, marginBottom: 5 },
  subtitle: { color: "#69766c", fontSize: 11, lineHeight: 17 },
  sectionTitle: { fontSize: 17, fontWeight: "800", color: "#1d2521", marginBottom: 7 },
  sectionGap: { marginTop: 27 },
  help: { color: "#778178", fontSize: 10, lineHeight: 15, marginBottom: 11 },
  input: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#e1e5dc", borderRadius: 5, padding: 13, fontSize: 12, marginBottom: 10 },
  button: { backgroundColor: "#214c3a", padding: 14, alignItems: "center", borderRadius: 5 },
  buttonText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  disabled: { opacity: 0.6 },
  error: { color: "#a5362d", backgroundColor: "#fcece9", padding: 10, marginTop: 10, borderRadius: 5, fontSize: 11 },
  notice: { color: "#214c3a", backgroundColor: "#eaf1e4", padding: 10, marginTop: 10, borderRadius: 5, fontSize: 11 },
  tabs: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 28, marginBottom: 18 },
  tab: { paddingVertical: 9, paddingHorizontal: 11, borderRadius: 5, borderWidth: 1, borderColor: "#dce2d8" },
  activeTab: { backgroundColor: "#214c3a", borderColor: "#214c3a" },
  tabText: { color: "#46564a", fontSize: 10, fontWeight: "700" },
  activeTabText: { color: "#fff" },
  refreshButton: { marginLeft: "auto", padding: 8 },
  refresh: { color: "#214c3a", fontSize: 10, fontWeight: "700" },
  filters: { gap: 7, paddingVertical: 5, paddingBottom: 12 },
  filter: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: "#dce2d8" },
  filterSelected: { backgroundColor: "#214c3a", borderColor: "#214c3a" },
  filterText: { color: "#46564a", fontSize: 9, fontWeight: "700" },
  filterTextSelected: { color: "#fff" },
  empty: { padding: 19, alignItems: "center", borderWidth: 1, borderColor: "#e5e8df", borderRadius: 7, backgroundColor: "#fff" },
  emptyTitle: { fontWeight: "700", color: "#1d2521", marginBottom: 5, fontSize: 12 },
  orderCard: { padding: 15, borderRadius: 7, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e8df", marginBottom: 10 },
  orderTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  orderNumber: { color: "#71806f", fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  customer: { color: "#1d2521", fontSize: 15, fontWeight: "800", marginTop: 6 },
  total: { color: "#214c3a", fontWeight: "800", fontSize: 15 },
  status: { alignSelf: "flex-start", marginVertical: 9, color: "#385f45", backgroundColor: "#eaf1e4", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 11, fontSize: 9, fontWeight: "700" },
  unavailable: { color: "#884139", backgroundColor: "#fcece9" },
  detail: { color: "#647067", fontSize: 10, lineHeight: 16 },
  time: { color: "#929a92", fontSize: 9, marginTop: 8 },
  advanceButton: { backgroundColor: "#214c3a", padding: 11, alignItems: "center", borderRadius: 4, marginTop: 13 },
  advanceText: { color: "#fff", fontSize: 10, fontWeight: "700" },
  cancelButton: { padding: 10, alignItems: "center", marginTop: 5 },
  cancelText: { color: "#a5362d", fontSize: 10, fontWeight: "700" },
  inlineForm: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  flexInput: { flex: 1 },
  smallButton: { backgroundColor: "#214c3a", paddingVertical: 12, paddingHorizontal: 12, alignItems: "center", borderRadius: 5 },
  outlineButton: { borderWidth: 1, borderColor: "#dce2d8", paddingVertical: 11, paddingHorizontal: 12, alignItems: "center", borderRadius: 5 },
  outlineText: { color: "#214c3a", fontSize: 10, fontWeight: "700" },
  addMenuButton: { marginTop: 2 },
  menuCard: { padding: 14, borderRadius: 7, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e8df", marginBottom: 10 },
  menuName: { color: "#1d2521", fontSize: 13, fontWeight: "800", marginBottom: 5 },
  actionRow: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 8 },
  footer: { height: 40, borderTopWidth: 1, borderTopColor: "#e5e8df", alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  footerText: { fontSize: 9, color: "#778178" },
});
