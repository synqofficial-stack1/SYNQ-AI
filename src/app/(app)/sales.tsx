import { View } from 'react-native';

import { SalesMvp } from '@/components/sales-mvp';

export default function SalesScreen() {
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <SalesMvp />
    </View>
  );
}
