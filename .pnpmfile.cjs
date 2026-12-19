// openapi-typescript needs the TypeScript 5 compiler API, which TypeScript 7 doesn't ship:
// give it its own TypeScript 5 instead of the workspace's peer.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === "openapi-typescript") {
        delete pkg.peerDependencies?.typescript;
        pkg.dependencies = { ...pkg.dependencies, typescript: "5.9.3" };
      }
      return pkg;
    },
  },
};
