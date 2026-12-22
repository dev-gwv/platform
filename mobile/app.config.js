// Settings that come from the build's environment (EAS environment variables),
// layered over app.json. Google sign-in's config plugin needs the iOS client's
// URL scheme, so it is added only once that exists; until then the app builds
// without it and the sign-in screen shows no Google button.
module.exports = ({ config }) => {
  const iosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME
  // Android push needs Firebase's google-services.json (an EAS file secret,
  // never in git): without it the phone cannot get a push token at all.
  const googleServices = process.env.GOOGLE_SERVICES_JSON
  return {
    ...config,
    android: { ...config.android, ...(googleServices ? { googleServicesFile: googleServices } : {}) },
    plugins: [...(config.plugins ?? []), ...(iosUrlScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme }]] : [])],
  }
}
