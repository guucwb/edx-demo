import { FlexPlugin } from '@twilio/flex-plugin';
import React from 'react';
import EDXContextPanel from './components/EDXContextPanel';

const PLUGIN_NAME = 'EDXFlexPlugin';

export default class EDXFlexPlugin extends FlexPlugin {
  constructor() {
    super(PLUGIN_NAME);
  }

  init(flex, manager) {
    console.log('[EDX] Initializing EDX Flex Plugin v0.0.3');

    const panel = <EDXContextPanel key="edx-context-panel" manager={manager} />;

    try {
      flex.CRMContainer.Content.replace(panel, { sortOrder: -1 });
      console.log('[EDX] Registered in CRMContainer.Content');
    } catch (e) {
      console.warn('[EDX] CRMContainer unavailable, falling back to Panel2:', e.message);
      try {
        flex.AgentDesktopView.Panel2.Content.replace(panel, { sortOrder: -1 });
        console.log('[EDX] Registered in AgentDesktopView.Panel2.Content');
      } catch (e2) {
        console.error('[EDX] Both targets failed:', e2.message);
      }
    }
  }
}
