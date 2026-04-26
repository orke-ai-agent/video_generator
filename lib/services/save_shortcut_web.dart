// ignore_for_file: deprecated_member_use, avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;

typedef SaveShortcutHandle = StreamSubscription<html.KeyboardEvent>?;

SaveShortcutHandle registerGlobalSaveShortcut(void Function() onSave) {
  return html.window.onKeyDown.listen((event) {
    final key = (event.key ?? '').toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key == 's') {
      event.preventDefault();
      onSave();
    }
  });
}

void disposeGlobalSaveShortcut(SaveShortcutHandle handle) {
  handle?.cancel();
}
