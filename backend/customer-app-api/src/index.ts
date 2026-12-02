import {
  authRouter,
  createServer,
  readCorsOrigins,
  readDeliveryFee,
  readJwtSecret,
  readPort,
  startServer,
} from "@food/backend-core";
import { catalogRouter } from "@food/backend-core/routes/catalog";
import { customerOrdersRouter } from "@food/backend-core/routes/customer-orders";
import { publicConfigRouter } from "@food/backend-core/routes/public-config";

const port = readPort("CUSTOMER_API_PORT", 4101);
const deliveryFee = readDeliveryFee();
const server = await createServer({
  serviceName: "customer-app-api",
  port,
  origins: readCorsOrigins(),
  jwtSecret: readJwtSecret(),
  registerRoutes: async (app) => {
    await app.register(authRouter({ role: "customer", allowCustomerRegistration: true }), { prefix: "/api/v1" });
    await app.register(catalogRouter, { prefix: "/api/v1" });
    await app.register(customerOrdersRouter(deliveryFee), { prefix: "/api/v1" });
    await app.register(publicConfigRouter(deliveryFee), { prefix: "/api/v1" });
  },
});

await startServer(server, port);
server.log.info({ port }, "Customer API is ready to accept requests");
