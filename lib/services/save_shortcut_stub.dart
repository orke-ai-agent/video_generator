typedef SaveShortcutHandle = Object?;

SaveShortcutHandle registerGlobalSaveShortcut(void Function() onSave) {
  return null;
}

void disposeGlobalSaveShortcut(SaveShortcutHandle handle) {}
