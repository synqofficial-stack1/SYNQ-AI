import { Redirect } from 'expo-router';

// The separate Dashboard is stripped for the MVP; Sales is the default home.
export default function AppIndexRedirect() {
  return <Redirect href="/(app)/sales" />;
}
