# Online Food Order & Delivery

The project includes a customer Android app, a restaurant-owner Android app, and a customer/admin website. Each frontend connects to its own backend API.

## Project structure

```text
backend/
  customer-app-api/       Customer catalog, authentication, orders, and tracking API
  restaurant-owner-api/   Restaurant menu and order management API
  website-api/            Website storefront and admin management API
packages/
  backend-core/           Shared Fastify setup, validation, security, routes, and tests
  database/               Drizzle schema, migrations, Neon PostgreSQL client, and sample seed
  shared/                 Request schemas, DTOs, and order status types
frontend/
  customer-app/           Customer React Native app
  restaurant-owner-app/   Restaurant-owner React Native app
  website/                Customer storefront and admin website
```

The three backend services run as separate processes on separate ports. They share the Neon database and domain logic.

## Requirements

- Node.js 20.19+ and npm
- A Neon PostgreSQL database
- Android Studio and the Android SDK to run or build the Android apps
- A Twilio Verify service to send customer signup codes by SMS

## Setup

1. Copy `.env.example` to the repository root as `.env`. Put the rotated Neon `DATABASE_URL`, a random `JWT_SECRET` of at least 32 characters, and all real bootstrap/SMS credentials in this ignored local file only. Do not put live credentials in `.env.example` or commit `.env`.
2. Set `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, `OWNER_BOOTSTRAP_EMAIL`, and `OWNER_BOOTSTRAP_PASSWORD`. Bootstrap passwords must be 12–128 characters. Set `OWNER_RESTAURANT_ID` to the seeded restaurant UUID.
3. Configure the Twilio Verify values `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`. Configure the Verify service to send SMS with a six-digit code, enable the destination countries you need, and make sure the Twilio account can send messages there.
4. Install dependencies:

   ```sh
   npm install
   ```

5. Apply migrations and add the sample restaurant/menu. The sample seed uses the UUID shown in `.env.example` for `OWNER_RESTAURANT_ID`:

   ```sh
   npm run db:migrate
   npm run db:seed
   ```

   When the database schema changes, generate a migration first with `npm run db:generate`.
6. Start the entire system from the repository root:

   ```sh
   npm run dev
   ```

   This builds the shared backend packages, then starts all three APIs, the website, and both Expo app development servers together. Keep this terminal open. Start an Android emulator before running the command if you plan to test the Android apps.

   To run only the backend services, use `npm run dev:backend`. Start an individual backend with `npm run dev:backend:customer`, `npm run dev:backend:owner`, or `npm run dev:backend:website`.

## Backend services and routes

| Backend | Default port | Main routes |
|---|---:|---|
| Customer app API | 4101 | Customer OTP, registration/login/session, catalog/config, authenticated order creation, and private tracking |
| Restaurant-owner API | 4102 | Owner login/session and protected order/category/menu management |
| Website API | 4103 | Customer auth/catalog/order/tracking and admin login/session plus protected order/restaurant/menu management |

- Every service exposes `/health` for liveness and `/ready` to check the database connection.
- Protected routes require `Authorization: Bearer <JWT>`. JWTs use HS256 and expire after eight hours.
- Customer signup requires phone verification by SMS, followed by account registration with email and password. Customer login continues to use email and password.
- The customer OTP endpoints are `POST /api/v1/auth/otp/send` and `POST /api/v1/auth/otp/verify`. The registration endpoint is `POST /api/v1/auth/register`; login and session endpoints are `POST /api/v1/auth/login` and `GET /api/v1/auth/me`.
- Bangladesh mobile numbers in local `01...` format are accepted and normalized to `+880` E.164 format. International numbers must include their country code.
- OTP codes are managed by Twilio Verify and are not stored in the application database. The API limits send/verify requests, and a successful verification produces a short-lived proof required for signup. If Twilio credentials are missing, OTP endpoints return `503`.
- Owner and admin accounts are created on first backend startup from the bootstrap credentials in `.env`. Passwords are stored as bcrypt hashes. The owner account is scoped to `OWNER_RESTAURANT_ID`.
- Android apps store access tokens in Expo SecureStore. Website tokens are kept in memory, so a page reload requires signing in again.
- Order creation requires a UUID `Idempotency-Key`. Retrying the same key and payload does not create a duplicate order; using the same key with different content returns `409`.
- Order tracking requires the returned token in the `x-order-token` header. Only a hash of the token is stored; invalid order IDs and tokens return the same `404`.
- Order totals are calculated by the server from database prices. Invalid quantities, unavailable or cross-restaurant menu items, duplicate item IDs, invalid state transitions, duplicate slugs/categories, and invalid credentials are rejected.
- The global rate limit is 120 requests per minute; order creation is limited to 6 per minute and tracking to 20 per minute. Configure allowed website origins with `CORS_ORIGINS`.

## Run the frontends

The `npm run dev` command starts all frontends together with the backend. To start a frontend separately, use:

```sh
npm run dev:web
npm run dev:mobile
npm run dev:owner
```

- Website: `http://localhost:3000`; its default API URL is `http://localhost:4103`.
- Android emulator API URLs: customer `http://10.0.2.2:4101`, owner `http://10.0.2.2:4102`.
- Customer Expo Metro uses port `8081`; the owner app uses port `8082`, so both can run at the same time.
- API URL templates are in `frontend/customer-app/.env.example`, `frontend/restaurant-owner-app/.env.example`, and `frontend/website/.env.example`. Copy each to the corresponding frontend's local `.env` or `.env.local` and set the public API URL as needed.
- For a physical Android device, use your computer's LAN IP for the app API URLs, for example `http://192.168.1.20:4101` and `http://192.168.1.20:4102`.
- Sign in to the owner app with the owner bootstrap credentials. Sign in to the website admin page at `/admin` with the admin bootstrap credentials.

## Application features

- **Customer Android app and website:** phone-OTP-verified signup, email/password login, restaurant/menu browsing, cart, authenticated cash-on-delivery checkout, server-configured delivery fee, idempotent order submission, and private order tracking with automatic status refresh.
- **Restaurant-owner Android app:** filter orders by status; accept, prepare, dispatch, deliver, or cancel orders; create categories; add/edit menu items; and toggle item availability.
- **Website admin:** filter and update orders; create/edit/activate restaurants; browse a restaurant menu; edit menu items; and toggle item availability.
- Not yet included: customer order-history UI, online payments, rider dispatch, JWT refresh/revocation, and password reset.

## Database design

Drizzle migrations create `restaurants`, `users`, `menu_categories`, `menu_items`, `orders`, and `order_items`. Orders reference customers, restaurants, and menu items; `users.role` scopes customer/owner/admin access. Customer phone numbers are unique and stored with `phone_verified_at`. Twilio Verify manages OTP codes. Order records store totals, status, idempotency keys, private tracking-token hashes, timestamps, and item-price snapshots.

Schema: `packages/database/src/schema.ts`  
Migrations: `packages/database/migrations/`

## Validation

```sh
npm run typecheck:backend
npm run typecheck:apps
npm run build:web
npm run test:backend
npm run build:backend
```

Never put backend secrets in frontend `NEXT_PUBLIC_*` or `EXPO_PUBLIC_*` variables; those variables are only for public API base URLs. If a database password is exposed, rotate it in Neon and store the replacement only in the ignored root `.env`.

## Production considerations

The bootstrap owner is restricted to one `OWNER_RESTAURANT_ID`. Before production deployment, configure HTTPS, a production CORS allowlist, secure secret management, password reset, token refresh/revocation, monitoring, database backups, and Twilio destination-country/billing settings.
