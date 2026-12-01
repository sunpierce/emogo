import { Text } from 'react-native';
import { Tabs } from 'expo-router';
import { C } from '../../lib/config';

const icon = (emoji) => ({ focused }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{emoji}</Text>;

export default function TabsLayout () {
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: C.accent, headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen name='index' options={{ title: 'EmoGo', tabBarLabel: 'Home', tabBarIcon: icon('🏠') }} />
      <Tabs.Screen name='history' options={{ title: 'My data', tabBarLabel: 'My data', tabBarIcon: icon('🗂️') }} />
      <Tabs.Screen name='settings' options={{ title: 'Settings', tabBarIcon: icon('⚙️') }} />
    </Tabs>
  );
}
