import type { UiCommand, UiCommandType } from "./contracts";

export type UiCommandHandler<T extends UiCommandType = UiCommandType> = (
  command: Extract<UiCommand, { type: T }>,
) => void;

export type AnyUiCommandHandler = (command: UiCommand) => void;

export class CommandBus {
  private readonly handlers = new Map<UiCommandType, Set<AnyUiCommandHandler>>();
  private readonly anyHandlers = new Set<AnyUiCommandHandler>();

  on<T extends UiCommandType>(type: T, handler: UiCommandHandler<T>): () => void {
    let bucket = this.handlers.get(type);
    if (!bucket) {
      bucket = new Set();
      this.handlers.set(type, bucket);
    }
    const wrapped = handler as AnyUiCommandHandler;
    bucket.add(wrapped);
    return () => {
      bucket?.delete(wrapped);
      if (bucket && bucket.size === 0) {
        this.handlers.delete(type);
      }
    };
  }

  onAny(handler: AnyUiCommandHandler): () => void {
    this.anyHandlers.add(handler);
    return () => {
      this.anyHandlers.delete(handler);
    };
  }

  dispatch(command: UiCommand): void {
    const bucket = this.handlers.get(command.type);
    if (bucket) {
      for (const handler of [...bucket]) {
        handler(command);
      }
    }
    for (const handler of [...this.anyHandlers]) {
      handler(command);
    }
  }

  clear(): void {
    this.handlers.clear();
    this.anyHandlers.clear();
  }
}
