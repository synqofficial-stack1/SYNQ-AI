import 'react-native';

// react-native-web passes `hovered` to Pressable style callbacks at runtime,
// though React Native's stock type definition only lists `pressed`.
declare module 'react-native' {
  interface PressableStateCallbackType {
    readonly hovered?: boolean;
  }
}
