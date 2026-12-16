import { Alert, Platform } from 'react-native';
import { withAndroidSystemDialog } from './android-system-dialog';
import { authGeneration } from './auth';
import { t } from './i18n';

/** A system alert may briefly take Android window focus. Only confirm after focus returns to the same session. */
export async function confirmCommand(title: string, message: string, action: string, destructive = false) {
  const owner = authGeneration();
  const open = () => new Promise<boolean>(resolve => {
    Alert.alert(title, message, [
      { text: t('cancel'), style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
  try {
    const confirmed = Platform.OS === 'android' ? await withAndroidSystemDialog(open) : await open();
    return confirmed && owner === authGeneration();
  } catch {
    return false;
  }
}
