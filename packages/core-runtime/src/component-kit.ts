import { z } from 'zod';
import { formatApprovalTerminalCard, renderUiDocumentCard } from './adapters/terminal-card.js';
import { runCommand } from './run-command.js';
import type { AnyComponentDefinition, ComponentDefinition } from './types.js';

/**
 * 타입 추론을 돕는 항등 함수. manifest에서 입력 스키마 타입을 execute · toUiDocument까지 이어 준다.
 */
export function defineComponent<TInput, TNormalized = TInput, TSummary = unknown, TUiPayload = unknown>(
  definition: ComponentDefinition<TInput, TNormalized, TSummary, TUiPayload>,
): AnyComponentDefinition {
  return definition as unknown as AnyComponentDefinition;
}

/**
 * 저장소 밖 컴포넌트에 런타임이 넘겨주는 도구 모음.
 * manifest가 `export default (kit) => kit.defineComponent({...})` 형태로 이것을 받아 쓰면
 * 컴포넌트 폴더에 node_modules가 없어도 되고, zod도 런타임과 같은 인스턴스를 쓰게 되어
 * `inputSchema instanceof z.ZodObject` 같은 판별이 어긋나지 않는다.
 */
export const componentKit = {
  z,
  defineComponent,
  runCommand,
  renderUiDocumentCard,
  formatApprovalTerminalCard,
};

export type ComponentKit = typeof componentKit;

export type ComponentFactory = (
  kit: ComponentKit,
) => AnyComponentDefinition | Promise<AnyComponentDefinition>;
