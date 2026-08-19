import { FlexPlugin, loadPlugin } from '@twilio/flex-plugin';
import EDXFlexPlugin from './EDXFlexPlugin';

// FlexPlugin.loadPlugin satisfies the build validator.
// Flex 2.x runtime may not have it as a static method, so we fall back to loadPlugin().
try {
  FlexPlugin.loadPlugin(EDXFlexPlugin);
} catch (_) {
  loadPlugin(EDXFlexPlugin);
}
