#!/usr/bin/env node
/**
 * Release helper: verify the monorepo, build it, and pack publishable tarballs.
 *
 * Usage:
 *   node scripts/release.mjs            # verify, build, pack into release/
 *   node scripts/release.mjs --verify   # verify only (no pack)
 *
 * Publishing to npm is intentionally left to CI (see .github/workflows/release.yml).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const verifyOnly = process.argv.includes("--verify");

function run(command, args, options = {}) {
  process.stdout.write(`\n$ ${command} ${args.join(" ")}\n`);
  execFileSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
}

function fail(message) {
  process.stderr.write(`\nrelease: ${message}\n`);
  process.exit(1);
}

const root = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const packageDirs = [
  ...readdirSync(join(ROOT, "packages")).map((name) => join("packages", name)),
  ...readdirSync(join(ROOT, "apps")).map((name) => join("apps", name)),
].filter((dir) => {
  try {
    return statSync(join(ROOT, dir, "package.json")).isFile();
  } catch {
    return false;
  }
});

const packages = packageDirs.map((dir) => ({
  dir,
  manifest: JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8")),
}));

process.stdout.write(`OpenScrape ${root.version}: ${packages.length} publishable packages\n`);

const mismatched = packages.filter((pkg) => pkg.manifest.version !== root.version);
if (mismatched.length > 0) {
  fail(
    `version mismatch: ${mismatched
      .map((pkg) => `${pkg.manifest.name}@${pkg.manifest.version}`)
      .join(", ")} (root is ${root.version})`,
  );
}

run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["typecheck"]);
run("pnpm", ["lint"]);
run("pnpm", ["test"]);
run("pnpm", ["build"]);

if (verifyOnly) {
  process.stdout.write("\nVerification passed.\n");
  process.exit(0);
}

const releaseDir = join(ROOT, "release");
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

for (const pkg of packages) {
  run("pnpm", ["pack", "--pack-destination", releaseDir], { cwd: join(ROOT, pkg.dir) });
}

const tarballs = readdirSync(releaseDir).filter((file) => file.endsWith(".tgz"));
process.stdout.write(`\nPacked ${tarballs.length} tarball(s) into ${releaseDir}:\n`);
for (const file of tarballs.sort()) process.stdout.write(`  ${file}\n`);
process.stdout.write(
  "\nReview the tarballs, then publish from CI with PUBLISH_NPM=true and NPM_TOKEN set.\n",
);
