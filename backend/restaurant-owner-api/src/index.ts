import {
  createServer,
  ensureBootstrapUser,
  readBootstrapAccount,
  readCorsOrigins,
  readJwtSecret,
  readPort,
  readRestaurantId,
  startServer,
} from "@food/backend-core";
import { ownerRouter } from "@food/backend-core/routes/owner";
import { authRouter } from "@food/backend-core/routes/auth";

const port = readPort("OWNER_API_PORT", 4102);
const restaurantId = readRestaurantId();
const ownerAccount = readBootstrapAccount("OWNER");
await ensureBootstrapUser({ ...ownerAccount, role: "owner", restaurantId });
const server = await createServer({
  serviceName: "restaurant-owner-api",
  port,
  origins: readCorsOrigins(),
  jwtSecret: readJwtSecret(),
  registerRoutes: async (app) => {
    await app.register(authRouter({ role: "owner" }), { prefix: "/api/v1" });
    await app.register(ownerRouter({ restaurantId }), {
      prefix: "/api/v1",
    });
  },
});

await startServer(server, port);
server.log.info({ port, restaurantId }, "Restaurant Owner API is ready");
