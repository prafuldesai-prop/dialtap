// Set the rep app's version in tauri.conf.json, package.json and Cargo.toml (used by release.ps1).
// usage: node scripts/set-version.mjs <apps/desktop dir> [1.2.3]   (no version = bump the last number)
import fs from "node:fs";
import path from "node:path";

const [dir, wanted] = process.argv.slice(2);
const confPath = path.join(dir, "src-tauri", "tauri.conf.json");
const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
let v = wanted;
if (!v) {
  const p = conf.version.split(".").map(Number);
  p[2] += 1;
  v = p.join(".");
}
if (!/^\d+\.\d+\.\d+$/.test(v)) {
  console.error("Version must look like 1.2.3");
  process.exit(1);
}
conf.version = v;
fs.writeFileSync(confPath, JSON.stringify(conf, null, 2) + "\n");

const pkgPath = path.join(dir, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.version = v;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

const cargoPath = path.join(dir, "src-tauri", "Cargo.toml");
fs.writeFileSync(cargoPath, fs.readFileSync(cargoPath, "utf8").replace(/^version = ".*"$/m, `version = "${v}"`));
console.log(v);
