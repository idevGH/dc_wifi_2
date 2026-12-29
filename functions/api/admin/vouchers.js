import * as XLSX from "xlsx";

const PLAN_CATALOG = {
  "1h-1d": { planId: "1h-1d", planName: "1 Hour", planHours: 1, devices: 1 },
  "1h-2d": {
    planId: "1h-2d",
    planName: "1 Hour Duo",
    planHours: 1,
    devices: 2,
  },
  "24h-1d": {
    planId: "24h-1d",
    planName: "1 Day (24 Hours)",
    planHours: 24,
    devices: 1,
  },
  "24h-2d": {
    planId: "24h-2d",
    planName: "1 Day Duo",
    planHours: 24,
    devices: 2,
  },
  "720h-1d": {
    planId: "720h-1d",
    planName: "1 Month (30 Days)",
    planHours: 720,
    devices: 1,
  },
  "720h-2d": {
    planId: "720h-2d",
    planName: "1 Month Duo",
    planHours: 720,
    devices: 2,
  },
};

function extractCodesFromWorkbookBase64(base64) {
  const buf = Buffer.from(base64, "base64");
  const wb = XLSX.read(buf, { type: "buffer" });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "" });

  const codes = [];
  for (const row of rows) {
    for (const cell of row) {
      const val = String(cell ?? "").trim();
      if (!val) continue;
      if (/^(code|voucher|voucher_?code|pin|token)$/i.test(val)) continue;
      codes.push(val);
    }
  }
  return [...new Set(codes)];
}

app.post("/admin/import-vouchers", requireApiKey, async (req, res) => {
  try {
    const { planId, fileBase64, codes: rawCodes, batchLabel } = req.body || {};
    const plan = PLAN_CATALOG[planId];
    if (!plan) {
      return res.status(400).json({ error: "Invalid or missing planId." });
    }

    const codes =
      Array.isArray(rawCodes) && rawCodes.length
        ? [...new Set(rawCodes.map((c) => String(c).trim()).filter(Boolean))]
        : fileBase64
          ? extractCodesFromWorkbookBase64(fileBase64)
          : [];

    if (!codes.length) {
      return res
        .status(400)
        .json({ error: "No voucher codes found in the file." });
    }

    // Ensure unique index on `code` in MongoDB so duplicates cannot slip in:
    // await Voucher.collection.createIndex({ code: 1 }, { unique: true });
    const ops = codes.map((code) => ({
      updateOne: {
        filter: { code },
        update: {
          $setOnInsert: {
            code,
            planId: plan.planId,
            planName: plan.planName,
            planHours: plan.planHours,
            devices: plan.devices,
            status: "available",
            batchLabel: batchLabel || null,
            importedAt: new Date(),
            assignedToPhone: null,
            assignedReference: null,
            assignedAt: null,
          },
        },
        upsert: true,
      },
    }));

    const result = await Voucher.bulkWrite(ops, { ordered: false });
    const inserted = result.upsertedCount ?? 0;
    const skippedDuplicates = codes.length - inserted;

    return res.json({
      ok: true,
      planId: plan.planId,
      totalParsed: codes.length,
      inserted,
      skippedDuplicates,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || "Failed to import vouchers." });
  }
});
