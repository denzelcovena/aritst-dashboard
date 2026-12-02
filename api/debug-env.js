module.exports = (req, res) => {
  const names = ["APIFY_TOKEN", "SUPABASE_URL", "SUPABASE_ANON_KEY", "CRON_SECRET"];
  const out = {};
  names.forEach((n) => {
    out[n] = process.env[n] ? "set (length " + process.env[n].length + ")" : "MISSING";
  });
  out.anything_named_apify = Object.keys(process.env).filter((k) => /apify/i.test(k));
  out.environment = process.env.VERCEL_ENV;
  out.deployment = process.env.VERCEL_URL;
  res.status(200).json(out);
};
