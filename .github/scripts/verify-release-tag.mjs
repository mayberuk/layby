import { readFileSync } from "node:fs";

const tag = process.argv[2];
const versionTag = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
if (!versionTag.test(tag)) {
  console.error(`Expected a version tag such as v2.0.0, got ${tag}.`);
  process.exit(1);
}

for (const path of ["helper/package.json", "extension/package.json"]) {
  const { version } = JSON.parse(readFileSync(path, "utf8"));
  if (tag !== `v${version}`) {
    console.error(`${tag} does not match ${path} version ${version}.`);
    process.exit(1);
  }
}
