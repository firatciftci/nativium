export default {
  preprocess: {
    markup: ({ content }) => ({
      code: content.replaceAll("%greeting%", "preprocessed"),
    }),
  },
  compilerOptions: { discloseVersion: false },
};
