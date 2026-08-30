import { Router, type IRouter } from "express";
import healthRouter      from "./health";
import onboardingRouter  from "./onboarding";
import dashboardRouter   from "./dashboard";
import clientsRouter     from "./clients";
import vehiclesRouter    from "./vehicles";
import bookingsRouter    from "./bookings";
import quotationsRouter  from "./quotations";
import jobsRouter        from "./jobs";
import invoicesRouter    from "./invoices";
import teamRouter        from "./team";
import settingsRouter    from "./settings";
import authRouter        from "./auth";
import storageRouter     from "./storage";
import supportRouter     from "./support";
import billingRouter     from "./billing";

const router: IRouter = Router();

/**
 * Finance (cashier) role is view-only for operational workflow areas:
 * bookings/scheduling, service jobs, and quotations. They keep full access
 * to invoices, payments, and refunds for billing work.
 */
function financeReadOnly(req: any, res: any, next: any) {
  if (
    req.user?.role === "cashier" &&
    req.method !== "GET" &&
    req.method !== "HEAD" &&
    req.method !== "OPTIONS"
  ) {
    res.status(403).json({
      error: "The Finance role has view-only access to this area.",
    });
    return;
  }
  next();
}

router.use(healthRouter);
router.use(onboardingRouter);
router.use(dashboardRouter);
router.use(["/clients", "/vehicles"], financeReadOnly);
router.use(clientsRouter);
router.use(vehiclesRouter);
router.use("/bookings",   financeReadOnly, bookingsRouter);
router.use("/quotations", financeReadOnly, quotationsRouter);
router.use("/jobs",       financeReadOnly, jobsRouter);
router.use("/invoices",   invoicesRouter);
router.use("/team",       teamRouter);
router.use(settingsRouter);
router.use(supportRouter);
router.use(billingRouter);
router.use(authRouter);
router.use(storageRouter);

export default router;
