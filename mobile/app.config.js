export default ({ config }) => ({
  ...config,
  ios: {
    ...config.ios,
    entitlements: {
      ...config.ios?.entitlements,
      ...(process.env.EXPO_PUBLIC_TAP_TO_PAY_ENABLED === 'true'
        ? { 'com.apple.developer.proximity-reader.payment.acceptance': true }
        : {}),
    },
  },
});
