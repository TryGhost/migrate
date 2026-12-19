const defaultVersion = '2.0.0';

export default (version?: string) => {
    return {
        meta: {
            exported_on: Date.now(),
            version: version || defaultVersion
        },
        data: {}
    };
};
