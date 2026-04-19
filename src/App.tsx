/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import VoiceReader from "./components/VoiceReader";
import { Toaster } from "@/components/ui/sonner";

export default function App() {
  return (
    <div className="dark">
      <VoiceReader />
      <Toaster position="bottom-right" theme="dark" />
    </div>
  );
}
