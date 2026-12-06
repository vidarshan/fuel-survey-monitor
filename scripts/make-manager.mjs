// Prints SQL that creates the FIRST manager (run it against your database yourself).
//   node scripts/make-manager.mjs "Full Name" 1234
//   npx wrangler d1 execute fuel-survey-db --remote --command "<the printed SQL>"
// Passcodes are 4 digits.
const [name, pin] = process.argv.slice(2);
if (!name || !/^\d{4}$/.test(pin || "")) {
  console.error('Usage: node scripts/make-manager.mjs "Full Name" 1234   (passcode = exactly 4 digits)');
  process.exit(1);
}
const q = (s) => `'${s.replace(/'/g, "''")}'`;
console.log(`INSERT INTO users (name, role, pin) VALUES (${q(name.trim())}, 'Manager', ${q(pin)});`);
