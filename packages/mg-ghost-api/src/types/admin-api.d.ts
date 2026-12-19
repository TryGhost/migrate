declare module '@tryghost/admin-api' {
    // Typed as GhostAdminClient (src/lib/types.ts) where it is constructed, so published types never import
    // this untyped module.
    const GhostAdminAPI: new (options: {url: string; key: string; version: string}) => any;
    export default GhostAdminAPI;
}
