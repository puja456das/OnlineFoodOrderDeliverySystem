import { useEffect, useMemo, useRef, useState } from "react";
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
type MenuItem = { id: string; name: string; description: string; price: number };
type Restaurant = {
  id: string;
  name: string;
  cuisine: string;
  deliveryMinutes: number;
  menuItems: MenuItem[];
};
type CartLine = MenuItem & { quantity: number };

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4101";
const money = (amount: number) => `৳${amount.toFixed(0)}`;
const statusNames: Record<OrderStatus, string> = {
  placed: "Order received",
  confirmed: "Confirmed by restaurant",
  preparing: "Being prepared",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function createIdempotencyKey() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

async function readResponse<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result.error === "string" ? result.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return result as T;
}

export default function App() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [error, setError] = useState("");
  const [screen, setScreen] = useState<"menu" | "checkout" | "success" | "tracking">("menu");
  const [orderId, setOrderId] = useState("");
  const [trackingToken, setTrackingToken] = useState("");
  const [orderStatus, setOrderStatus] = useState<OrderStatus | null>(null);
  const [deliveryFee, setDeliveryFee] = useState(60);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authName, setAuthName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupPhone, setSignupPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [phoneVerificationToken, setPhoneVerificationToken] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authRestoring, setAuthRestoring] = useState(true);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const token = await SecureStore.getItemAsync("customer.accessToken");
        if (!token) return;
        const response = await fetch(`${API_URL}/api/v1/auth/me`, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (response.ok && active) {
          setAccessToken(token);
          const user = await readResponse<{ name: string; phone: string | null }>(response);
          setName(user.name);
          setPhone(user.phone ?? "");
        } else if (response.status === 401 || response.status === 403) {
          await SecureStore.deleteItemAsync("customer.accessToken");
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

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_URL}/api/v1/restaurants`).then((response) => readResponse<Restaurant[]>(response)),
      fetch(`${API_URL}/api/v1/config`).then((response) => readResponse<{ deliveryFee: number }>(response)),
    ])
      .then(([data, config]) => {
        if (!active) return;
        setRestaurants(data);
        setSelectedId(data[0]?.id ?? "");
        setDeliveryFee(config.deliveryFee);
      })
      .catch((cause: unknown) =>
        active && setError(cause instanceof Error ? cause.message : "Could not connect to the food service"),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const restaurant = restaurants.find((item) => item.id === selectedId);
  const cart: CartLine[] = useMemo(
    () =>
      (restaurant?.menuItems ?? [])
        .filter((item) => (quantities[item.id] ?? 0) > 0)
        .map((item) => ({ ...item, quantity: quantities[item.id] })),
    [quantities, restaurant],
  );
  const subtotal = cart.reduce((total, item) => total + item.price * item.quantity, 0);

  async function refreshTracking() {
    if (!orderId || !trackingToken) return;
    setTrackingLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/v1/orders/${orderId}/tracking`, {
        headers: { "x-order-token": trackingToken, "cache-control": "no-cache" },
      });
      const result = await readResponse<{ status: OrderStatus }>(response);
      setOrderStatus(result.status);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh order tracking");
    } finally {
      setTrackingLoading(false);
    }
  }

  useEffect(() => {
    if (screen !== "tracking" || !orderId || !trackingToken) return;
    void refreshTracking();
    const timer = setInterval(() => void refreshTracking(), 12_000);
    return () => clearInterval(timer);
  }, [screen, orderId, trackingToken]);

  function changeQuantity(itemId: string, delta: number) {
    attempt.current = null;
    setQuantities((current) => ({
      ...current,
      [itemId]: Math.max(0, (current[itemId] ?? 0) + delta),
    }));
  }

  async function placeOrder() {
    if (!restaurant || cart.length === 0) {
      setError("Add at least one menu item before checkout.");
      return;
    }
    if (name.trim().length < 2 || phone.trim().length < 7 || address.trim().length < 8) {
      setError("Enter your name, a valid phone number, and full delivery address.");
      return;
    }
    const payload = {
      restaurantId: restaurant.id,
      customerName: name.trim(),
      customerPhone: phone.trim(),
      deliveryAddress: address.trim(),
      items: cart.map((item) => ({ menuItemId: item.id, quantity: item.quantity })),
    };
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: createIdempotencyKey() };
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/api/v1/orders`, {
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
      setOrderStatus(result.status);
      attempt.current = null;
      setQuantities({});
      setScreen("success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not place your order");
    } finally {
      setSubmitting(false);
    }
  }

  async function authenticate() {
    if (authMode === "register" && !phoneVerificationToken) {
      setError("Verify your mobile number before creating an account.");
      return;
    }
    setAuthLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/api/v1/auth/${authMode === "register" ? "register" : "login"}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          authMode === "register"
            ? {
                name: authName.trim(),
                email: email.trim(),
                password,
                phone: signupPhone.trim(),
                phoneVerificationToken,
              }
            : { email: email.trim(), password },
        ),
      });
      const result = await readResponse<{ accessToken: string; user: { name: string; phone: string | null } }>(response);
      await SecureStore.setItemAsync("customer.accessToken", result.accessToken);
      setAccessToken(result.accessToken);
      setName(result.user.name);
      setPhone(result.user.phone ?? "");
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
      const response = await fetch(`${API_URL}/api/v1/auth/otp/send`, {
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
      const response = await fetch(`${API_URL}/api/v1/auth/otp/verify`, {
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

  async function signOut() {
    await SecureStore.deleteItemAsync("customer.accessToken");
    setAccessToken("");
    setPassword("");
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.logo}>bite<Text style={styles.logoGreen}>dash</Text><Text style={styles.logoDot}>.</Text></Text>
        {accessToken ? (
          <Pressable onPress={() => void signOut()}><Text style={styles.headerNote}>SIGN OUT</Text></Pressable>
        ) : <Text style={styles.headerNote}>FRESH FOOD, DELIVERED</Text>}
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {screen === "success" ? (
          <View style={styles.successCard}>
            <Text style={styles.successMark}>✓</Text>
            <Text style={styles.title}>Order received!</Text>
            <Text style={styles.body}>Your kitchen is getting started.</Text>
            <Text style={styles.orderCode}>Order {orderId}</Text>
            <Pressable style={styles.primaryButton} onPress={() => setScreen("tracking")}>
              <Text style={styles.primaryText}>Track my order</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => setScreen("menu")}>
              <Text style={styles.secondaryText}>Back to menu</Text>
            </Pressable>
          </View>
        ) : screen === "tracking" ? (
          <View style={styles.successCard}>
            <Pressable onPress={() => setScreen("success")}><Text style={styles.back}>← Order details</Text></Pressable>
            <Text style={styles.eyebrow}>LIVE ORDER STATUS</Text>
            <Text style={styles.title}>{orderStatus ? statusNames[orderStatus] : "Checking your order…"}</Text>
            <Text style={styles.body}>Updates automatically while this screen is open.</Text>
            <Text style={styles.orderCode}>Order {orderId}</Text>
            {trackingLoading && <ActivityIndicator color="#214c3a" />}
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Pressable style={styles.primaryButton} onPress={() => void refreshTracking()} disabled={trackingLoading}>
              <Text style={styles.primaryText}>Refresh status</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => setScreen("menu")}>
              <Text style={styles.secondaryText}>Back to menu</Text>
            </Pressable>
          </View>
        ) : screen === "checkout" ? (
          <>
            <Pressable onPress={() => setScreen("menu")}><Text style={styles.back}>← Back to menu</Text></Pressable>
            <Text style={styles.eyebrow}>YOUR ORDER</Text>
            <Text style={styles.title}>Almost there.</Text>
            {!accessToken ? (
              <>
                <Text style={styles.body}>{authMode === "login" ? "Sign in to place your order." : "Create an account to place your order."}</Text>
                {authMode === "register" && <>
                  <TextInput style={styles.input} placeholder="Your name" value={authName} onChangeText={setAuthName} maxLength={100} />
                  <TextInput
                    style={styles.input}
                    placeholder="Mobile number (+880 or international format)"
                    value={signupPhone}
                    onChangeText={(value) => { setSignupPhone(value); setPhoneVerificationToken(""); setOtpSent(false); }}
                    keyboardType="phone-pad"
                    maxLength={24}
                  />
                  <Pressable style={[styles.secondaryButton, authLoading && styles.disabled]} onPress={() => void sendPhoneOtp()} disabled={authLoading || signupPhone.trim().length < 7}>
                    <Text style={styles.secondaryText}>{otpSent ? "Resend SMS code" : "Send SMS code"}</Text>
                  </Pressable>
                  {otpSent && <>
                    <TextInput style={styles.input} placeholder="6-digit SMS code" value={otpCode} onChangeText={setOtpCode} keyboardType="number-pad" maxLength={6} />
                    <Pressable style={[styles.secondaryButton, authLoading && styles.disabled]} onPress={() => void verifyPhoneOtp()} disabled={authLoading || otpCode.length !== 6}>
                      {authLoading ? <ActivityIndicator color="#214c3a" /> : <Text style={styles.secondaryText}>{phoneVerificationToken ? "Phone verified" : "Verify phone"}</Text>}
                    </Pressable>
                  </>}
                </>}
                <TextInput style={styles.input} placeholder="Email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254} />
                <TextInput style={styles.input} placeholder="Password (at least 12 characters)" value={password} onChangeText={setPassword} secureTextEntry maxLength={128} />
                <Pressable style={[styles.primaryButton, (authLoading || authRestoring) && styles.disabled]} onPress={() => void authenticate()} disabled={authLoading || authRestoring || (authMode === "register" && !phoneVerificationToken)}>
                  {authLoading || authRestoring ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>{authMode === "login" ? "Sign in" : phoneVerificationToken ? "Create account" : "Verify phone to continue"}</Text>}
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => { setAuthMode(authMode === "login" ? "register" : "login"); setPhoneVerificationToken(""); setOtpSent(false); setOtpCode(""); }}>
                  <Text style={styles.secondaryText}>{authMode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}</Text>
                </Pressable>
              </>
            ) : <>
            {cart.map((item) => (
              <View style={styles.cartRow} key={item.id}>
                <Text style={styles.body}>{item.name} × {item.quantity}</Text>
                <Text style={styles.price}>{money(item.price * item.quantity)}</Text>
              </View>
            ))}
            <View style={styles.totalRow}><Text style={styles.body}>Total (incl. {money(deliveryFee)} delivery)</Text><Text style={styles.price}>{money(subtotal + deliveryFee)}</Text></View>
            <TextInput style={styles.input} placeholder="Your name" value={name} onChangeText={setName} maxLength={100} />
            <TextInput style={styles.input} placeholder="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={24} />
            <TextInput style={[styles.input, styles.address]} placeholder="Full delivery address" value={address} onChangeText={setAddress} multiline maxLength={500} />
            <Text style={styles.cashNote}>Cash on delivery</Text>
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Pressable style={[styles.primaryButton, submitting && styles.disabled]} onPress={() => void placeOrder()} disabled={submitting}>
              {submitting ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>Place my order · {money(subtotal + deliveryFee)}</Text>}
            </Pressable>
            </>}
          </>
        ) : (
          <>
            <View style={styles.hero}>
              <Text style={styles.eyebrow}>GOOD FOOD, GOOD MOOD</Text>
              <Text style={styles.heroTitle}>A little joy,{`\n`}on its way.</Text>
              <Text style={styles.body}>Fresh from your neighborhood kitchen.</Text>
            </View>
            <View style={styles.sectionTitle}>
              <View><Text style={styles.eyebrow}>PICK YOUR FAVORITE</Text><Text style={styles.title}>Today&apos;s menu</Text></View>
              {cart.length > 0 && <Pressable style={styles.bagButton} onPress={() => { setError(""); setScreen("checkout"); }}><Text style={styles.bagText}>Bag · {cart.reduce((sum, item) => sum + item.quantity, 0)}</Text></Pressable>}
            </View>
            {loading && <ActivityIndicator color="#214c3a" />}
            {!!error && <Text style={styles.error}>{error}</Text>}
            {!loading && restaurants.length === 0 && !error && <Text style={styles.body}>No restaurants are open yet.</Text>}
            {restaurants.length > 1 && restaurants.map((item) => (
              <Pressable key={item.id} onPress={() => { setSelectedId(item.id); setQuantities({}); attempt.current = null; }} style={[styles.restaurantPill, item.id === selectedId && styles.restaurantSelected]}>
                <Text style={[styles.restaurantText, item.id === selectedId && styles.restaurantTextSelected]}>{item.name}</Text>
              </Pressable>
            ))}
            {restaurant && <View style={styles.restaurantHeader}><Text style={styles.restaurantName}>{restaurant.name}</Text><Text style={styles.body}>{restaurant.cuisine} · {restaurant.deliveryMinutes} min</Text></View>}
            {restaurant?.menuItems.map((item, index) => (
              <View style={styles.menuCard} key={item.id}>
                <View style={[styles.foodIcon, { backgroundColor: ["#f3e9d8", "#e8eee1", "#f4e3d8", "#e4eeea"][index % 4] }]}>
                  <Text style={styles.foodEmoji}>{["🍔", "🍗", "🍟", "🥤"][index % 4]}</Text>
                </View>
                <View style={styles.menuDetails}><Text style={styles.menuName}>{item.name}</Text><Text style={styles.menuDescription}>{item.description}</Text><Text style={styles.price}>{money(item.price)}</Text></View>
                <Pressable style={styles.addButton} onPress={() => changeQuantity(item.id, 1)}>
                  <Text style={styles.addText}>{quantities[item.id] ? `+${quantities[item.id]}` : "+ Add"}</Text>
                </Pressable>
              </View>
            ))}
            {cart.length > 0 && <Pressable style={styles.primaryButton} onPress={() => { setError(""); setScreen("checkout"); }}>
              <Text style={styles.primaryText}>Continue to checkout · {money(subtotal + deliveryFee)}</Text>
            </Pressable>}
          </>
        )}
      </ScrollView>
      {screen === "menu" && <View style={styles.bottomBar}><Text style={styles.bottomCaption}>Good food, coming right up.</Text><Text style={styles.bottomMark}>bite<Text style={styles.logoGreen}>dash</Text><Text style={styles.logoDot}>.</Text></Text></View>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fbfaf7" },
  header: { height: 58, paddingHorizontal: 22, borderBottomWidth: 1, borderBottomColor: "#e7e8e1", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  logo: { fontSize: 24, fontWeight: "900", color: "#1d2521", letterSpacing: -1.5 },
  logoGreen: { color: "#214c3a" }, logoDot: { color: "#e59961" },
  headerNote: { fontSize: 9, color: "#758078", letterSpacing: 1.3, fontWeight: "700" },
  content: { padding: 21, paddingBottom: 35 },
  hero: { borderRadius: 9, backgroundColor: "#f0f1e7", padding: 23, marginBottom: 29 },
  eyebrow: { color: "#71806f", fontSize: 9, fontWeight: "800", letterSpacing: 1.5, marginBottom: 9 },
  heroTitle: { fontSize: 41, fontWeight: "800", letterSpacing: -2, lineHeight: 43, color: "#1d2521", marginBottom: 10 },
  title: { fontSize: 27, fontWeight: "800", letterSpacing: -1, color: "#1d2521", marginBottom: 17 },
  body: { color: "#758078", fontSize: 12, lineHeight: 18 },
  sectionTitle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bagButton: { backgroundColor: "#214c3a", paddingHorizontal: 13, paddingVertical: 10, borderRadius: 5 },
  bagText: { color: "white", fontWeight: "700", fontSize: 11 },
  restaurantHeader: { padding: 14, marginBottom: 10, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e7e8e1", borderRadius: 7 },
  restaurantName: { fontWeight: "800", fontSize: 15, marginBottom: 4, color: "#1d2521" },
  restaurantPill: { alignSelf: "flex-start", marginBottom: 8, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: "#d9dfd6" },
  restaurantSelected: { backgroundColor: "#214c3a", borderColor: "#214c3a" },
  restaurantText: { fontSize: 10, color: "#405146" }, restaurantTextSelected: { color: "#fff" },
  menuCard: { flexDirection: "row", alignItems: "center", padding: 10, borderRadius: 7, backgroundColor: "white", borderWidth: 1, borderColor: "#e7e8e1", marginBottom: 10 },
  foodIcon: { width: 70, height: 75, borderRadius: 5, justifyContent: "center", alignItems: "center" },
  foodEmoji: { fontSize: 37 },
  menuDetails: { flex: 1, paddingHorizontal: 11 },
  menuName: { color: "#1d2521", fontWeight: "700", fontSize: 12, marginBottom: 4 },
  menuDescription: { color: "#758078", fontSize: 9, lineHeight: 13, marginBottom: 6 },
  price: { fontWeight: "800", color: "#214c3a", fontSize: 12 },
  addButton: { borderWidth: 1, borderColor: "#d9dfd6", borderRadius: 4, paddingHorizontal: 9, paddingVertical: 7 },
  addText: { color: "#214c3a", fontSize: 10, fontWeight: "700" },
  primaryButton: { backgroundColor: "#214c3a", borderRadius: 5, paddingVertical: 15, paddingHorizontal: 13, alignItems: "center", marginTop: 16 },
  primaryText: { color: "white", fontWeight: "700", fontSize: 12 },
  secondaryButton: { paddingVertical: 13, alignItems: "center", marginTop: 7 },
  secondaryText: { color: "#214c3a", fontWeight: "700", fontSize: 12 },
  bottomBar: { height: 43, borderTopWidth: 1, borderTopColor: "#e7e8e1", alignItems: "center", justifyContent: "space-between", flexDirection: "row", paddingHorizontal: 22 },
  bottomCaption: { color: "#758078", fontSize: 9 }, bottomMark: { fontWeight: "900", color: "#1d2521", fontSize: 11 },
  back: { color: "#214c3a", fontWeight: "700", marginBottom: 25, fontSize: 12 },
  cartRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#e7e8e1" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 15, marginBottom: 8 },
  input: { padding: 13, borderRadius: 5, backgroundColor: "white", borderColor: "#e0e4dc", borderWidth: 1, marginBottom: 10, fontSize: 12 },
  address: { minHeight: 80, textAlignVertical: "top" },
  cashNote: { color: "#71806f", fontSize: 11, marginTop: 2 },
  error: { padding: 11, borderRadius: 5, backgroundColor: "#fcece9", color: "#a5362d", marginVertical: 9, fontSize: 11 },
  disabled: { opacity: 0.6 },
  successCard: { marginTop: 45, backgroundColor: "white", padding: 25, borderRadius: 9, alignItems: "stretch" },
  successMark: { alignSelf: "center", color: "#214c3a", backgroundColor: "#e8f0df", borderRadius: 30, width: 48, height: 48, textAlign: "center", textAlignVertical: "center", fontSize: 25, marginBottom: 17, overflow: "hidden" },
  orderCode: { fontSize: 10, color: "#758078", marginTop: 15, textAlign: "center" },
});
