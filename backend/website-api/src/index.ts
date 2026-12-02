import {
  adminRouter,
  authRouter,
  createServer,
  ensureBootstrapUser,
  readBootstrapAccount,
  readCorsOrigins,
  readDeliveryFee,
  readJwtSecret,
  readPort,
  startServer,
} from "@food/backend-core";
import { catalogRouter } from "@food/backend-core/routes/catalog";
import { customerOrdersRouter } from "@food/backend-core/routes/customer-orders";
import { publicConfigRouter } from "@food/backend-core/routes/public-config";

const port = readPort("WEBSITE_API_PORT", 4103);
const deliveryFee = readDeliveryFee();
const adminAccount = readBootstrapAccount("ADMIN");
await ensureBootstrapUser({ ...adminAccount, role: "admin" });
const server = await createServer({
  serviceName: "website-api",
  port,
  origins: readCorsOrigins(),
  jwtSecret: readJwtSecret(),
  registerRoutes: async (app) => {
    await app.register(authRouter({ role: "customer", allowCustomerRegistration: true }), { prefix: "/api/v1" });
    await app.register(authRouter({ role: "admin" }), { prefix: "/api/v1/admin" });
    await app.register(catalogRouter, { prefix: "/api/v1" });
    await app.register(customerOrdersRouter(deliveryFee), { prefix: "/api/v1" });
    await app.register(publicConfigRouter(deliveryFee), { prefix: "/api/v1" });
    await app.register(adminRouter(), { prefix: "/api/v1" });
  },
});

await startServer(server, port);
server.log.info({ port }, "Website API is ready");
