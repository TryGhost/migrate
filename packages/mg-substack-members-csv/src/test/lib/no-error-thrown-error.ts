class NoErrorThrownError extends Error {}

const getError = async (call: () => Promise<unknown>): Promise<unknown> => {
    try {
        await call();

        throw new NoErrorThrownError();
    } catch (error) {
        return error;
    }
};

export {NoErrorThrownError, getError};
