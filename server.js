import express from "express";
import mongoose from "mongoose";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const BACKEND_API_KEY = process.env.BACKEND_API_KEY;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

if (!MONGODB_URI) {
  throw new Error("Missing MONGODB_URI");
}

await mongoose.connect(MONGODB_URI, {
  dbName: process.env.MONGODB_DB || "dcwifi",
});

const voucherSchema = new mongoose.Schema(
  {
    code: String,
    planId: String,
    planHours: Number,
    planName: String,
    devices: Number,
    status: String,
    assignedToPhone: String,
    assignedReference: String,
    assignedAt: Date,
  },
  { strict: false, timestamps: true },
);

const transactionSchema = new mongoose.Schema(
  {
    reference: String,
    name: String,
    phone: String,
    planId: String,
    planHours: Number,
    devices: Number,
    amount: Number,
    status: String,
    voucherCode: String,
    smsSent: Boolean,
    needsManualVoucher: Boolean,
    confirmedByAdmin: Boolean,
    confirmedAt: Date,
    paidAt: Date,
  },
  { strict: false, timestamps: true },
);

const Voucher =
  mongoose.models.Voucher ||
  mongoose.model("Voucher", voucherSchema, "vouchers");
const Transaction =
  mongoose.models.Transaction ||
  mongoose.model("Transaction", transactionSchema, "transactions");

app.use("/admin", (req, res, next) => {
  const key = req.header("x-api-key");
  if (!BACKEND_API_KEY || key !== BACKEND_API_KEY) {
    return res.status(401).json({ error: "Unauthorized backend request" });
  }
  next();
});

const PLAN_LABELS = {
  "1h-1d": { plan: "1 Hour", devices: 1 },
  "1h-2d": { plan: "1 Hour Duo", devices: 2 },
  "24h-1d": { plan: "1 Day (24 Hours)", devices: 1 },
  "24h-2d": { plan: "1 Day Duo", devices: 2 },
  "720h-1d": { plan: "1 Month (30 Days)", devices: 1 },
  "720h-2d": { plan: "1 Month Duo", devices: 2 },
};

app.post("/admin/vouchers", async (_req, res) => {
  try {
    const availableDocs = await Voucher.find({ status: "available" }).lean();
    const countsByPlan = new Map();

    for (const doc of availableDocs) {
      const key =
        doc.planId || `${doc.planHours || "unknown"}h-${doc.devices || 1}d`;
      const meta = PLAN_LABELS[key] || {
        plan: doc.planName || key,
        devices: Number(doc.devices) || 1,
      };
      const current = countsByPlan.get(key) || {
        planId: key,
        plan: meta.plan,
        devices: meta.devices,
        available: 0,
      };
      current.available += 1;
      countsByPlan.set(key, current);
    }

    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const recentTx = await Transaction.find({})
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    let soldToday = 0;
    let pendingIssues = 0;

    for (const tx of recentTx) {
      const createdAt = tx.createdAt ? new Date(tx.createdAt) : null;
      if (createdAt && createdAt >= startOfToday && tx.status === "success") {
        soldToday += 1;
      }
      if (
        tx.status === "pending" ||
        tx.status === "failed" ||
        tx.needsManualVoucher ||
        (tx.status === "success" && !tx.voucherCode)
      ) {
        pendingIssues += 1;
      }
    }

    return res.json({
      ok: true,
      totalAvailable: availableDocs.length,
      soldToday,
      pendingIssues,
      byPlan: Array.from(countsByPlan.values()).sort((a, b) =>
        a.plan.localeCompare(b.plan),
      ),
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || "Failed to load inventory" });
  }
});

function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPhoneVariants(raw = "") {
  const digits = String(raw).replace(/\D/g, "");
  const variants = new Set();
  if (digits.length >= 9) {
    variants.add(digits);
    if (digits.startsWith("233") && digits.length === 12) {
      variants.add("0" + digits.slice(3));
      variants.add(digits.slice(3));
    } else if (digits.startsWith("0") && digits.length === 10) {
      variants.add("233" + digits.slice(1));
      variants.add(digits.slice(1));
    }
  }
  return Array.from(variants);
}

app.post("/admin/client", async (req, res) => {
  try {
    const q = String(req.body?.q || "").trim();
    if (!q) return res.status(400).json({ error: "Query 'q' is required." });

    const safeQ = escapeRegex(q);
    const orConditions = [
      { name: { $regex: safeQ, $options: "i" } },
      { reference: { $regex: safeQ, $options: "i" } },
    ];
    for (const v of buildPhoneVariants(q)) {
      orConditions.push({ phone: { $regex: escapeRegex(v), $options: "i" } });
    }

    const docs = await Transaction.find({ $or: orConditions })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const results = docs.map((doc) => {
      const hasIssue =
        (doc.status === "success" && !doc.voucherCode) ||
        doc.status === "failed" ||
        doc.status === "pending";

      return {
        reference: doc.reference || "-",
        name: doc.name || "-",
        phone: doc.phone || "-",
        planId: doc.planId || `${doc.planHours || "?"}h`,
        amount: doc.amount ?? "-",
        status: doc.status || "unknown",
        voucherCode: doc.voucherCode || null,
        smsSent: Boolean(doc.smsSent),
        hasIssue,
        issueReason:
          doc.status === "success" && !doc.voucherCode
            ? "Paid but no voucher assigned"
            : doc.status === "failed"
              ? "Payment failed"
              : doc.status === "pending"
                ? "Payment pending / unconfirmed"
                : null,
        createdAt: doc.createdAt || null,
      };
    });

    return res.json({ ok: true, results });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || "Failed to look up client" });
  }
});

app.post("/admin/confirm", async (req, res) => {
  try {
    const ref = String(req.body?.reference || "").trim();
    if (!ref)
      return res
        .status(400)
        .json({ error: "Transaction reference is required." });

    const tx = await Transaction.findOne({ reference: ref });
    if (!tx)
      return res
        .status(404)
        .json({ error: `No transaction found for "${ref}".` });

    if (tx.status === "success" && tx.voucherCode) {
      return res.json({
        ok: true,
        status: "success",
        voucherCode: tx.voucherCode,
        message: "Transaction was already confirmed and voucher assigned.",
      });
    }

    if (!PAYSTACK_SECRET_KEY) {
      return res
        .status(500)
        .json({ error: "PAYSTACK_SECRET_KEY is not configured." });
    }

    const payRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`,
      { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } },
    );
    const payData = await payRes.json();

    if (!payRes.ok || !payData.status || payData.data?.status !== "success") {
      return res.status(400).json({
        ok: false,
        status: payData.data?.status || "failed",
        voucherCode: null,
        message: `Paystack reports status: ${payData.data?.status || "unknown"}.`,
      });
    }

    const filter = { status: "available" };
    if (tx.planId) filter.planId = tx.planId;
    else if (tx.planHours) {
      filter.planHours = Number(tx.planHours);
      if (tx.devices) filter.devices = Number(tx.devices);
    }

    const voucher = await Voucher.findOneAndUpdate(
      filter,
      {
        $set: {
          status: "assigned",
          assignedToPhone: tx.phone || null,
          assignedReference: ref,
          assignedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );

    if (!voucher?.code) {
      tx.status = "success";
      tx.needsManualVoucher = true;
      await tx.save();
      return res.status(409).json({
        ok: false,
        status: "success_no_voucher",
        voucherCode: null,
        message:
          "Payment verified on Paystack, but no available voucher matched this plan.",
      });
    }

    tx.status = "success";
    tx.voucherCode = voucher.code;
    tx.confirmedByAdmin = true;
    tx.confirmedAt = new Date();
    tx.needsManualVoucher = false;
    await tx.save();

    return res.json({
      ok: true,
      status: "success",
      voucherCode: voucher.code,
      message: `Transaction verified and voucher ${voucher.code} assigned.`,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || "Failed to confirm transaction" });
  }
});

app.listen(PORT, () => console.log(`Admin API listening on :${PORT}`));
