// Settings that come from the build's environment (EAS environment variables),
// layered over app.json. Google sign-in's config plugin needs the iOS client's
// URL scheme, so it is added only once that exists; until then the app builds
// without it and the sign-in screen shows no Google button.
module.exports = ({ config }) => {
  const iosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME
  return {
    ...config,
    plugins: [...(config.plugins ?? []), ...(iosUrlScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme }]] : [])],
  }
}
