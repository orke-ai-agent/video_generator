// ignore_for_file: deprecated_member_use, avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:convert';
import 'dart:html' as html;

import 'package:flutter/foundation.dart';

class PickedLibraryAsset {
  const PickedLibraryAsset({
    required this.fileName,
    required this.mimeType,
    required this.bytes,
    required this.base64Data,
  });

  final String fileName;
  final String mimeType;
  final Uint8List bytes;
  final String base64Data;
}

Future<PickedLibraryAsset?> pickLibraryImageAsset() async {
  final completer = Completer<PickedLibraryAsset?>();
  final input = html.FileUploadInputElement()..accept = 'image/*';

  input.onChange.listen((_) {
    final file = input.files?.isNotEmpty == true ? input.files!.first : null;
    debugPrint(
      '[LibraryAssetPicker] onChange files=${input.files?.length ?? 0}',
    );
    if (file == null) {
      debugPrint('[LibraryAssetPicker] No file selected.');
      if (!completer.isCompleted) {
        completer.complete(null);
      }
      return;
    }

    debugPrint(
      '[LibraryAssetPicker] Reading file name=${file.name} type=${file.type} size=${file.size}',
    );

    final reader = html.FileReader();
    reader.onError.listen((_) {
      debugPrint('[LibraryAssetPicker] FileReader error=${reader.error}');
      if (!completer.isCompleted) {
        completer.completeError(
          reader.error ?? Exception('Image read failed.'),
        );
      }
    });
    reader.onLoadEnd.listen((_) {
      final result = reader.result;
      debugPrint(
        '[LibraryAssetPicker] onLoadEnd resultType=${result.runtimeType}',
      );
      if (result is! String || !result.startsWith('data:')) {
        if (!completer.isCompleted) {
          completer.completeError(
            Exception(
              'Image bytes are unavailable. Unexpected result type: ${result.runtimeType}',
            ),
          );
        }
        return;
      }

      final commaIndex = result.indexOf(',');
      if (commaIndex < 0 || commaIndex >= result.length - 1) {
        if (!completer.isCompleted) {
          completer.completeError(
            Exception('Image bytes are unavailable. Data URL is malformed.'),
          );
        }
        return;
      }

      final metadata = result.substring(0, commaIndex);
      final base64Data = result.substring(commaIndex + 1);
      final bytes = base64Decode(base64Data);
      if (bytes.isEmpty) {
        if (!completer.isCompleted) {
          completer.completeError(
            Exception('Image bytes are unavailable. Base64 payload is empty.'),
          );
        }
        return;
      }

      if (!completer.isCompleted) {
        final mimeType = file.type.trim().isEmpty
            ? (metadata
                      .replaceFirst('data:', '')
                      .split(';')
                      .first
                      .trim()
                      .isEmpty
                  ? 'image/png'
                  : metadata.replaceFirst('data:', '').split(';').first)
            : file.type;
        debugPrint(
          '[LibraryAssetPicker] Read success name=${file.name} mimeType=$mimeType bytes=${bytes.length}',
        );
        completer.complete(
          PickedLibraryAsset(
            fileName: file.name,
            mimeType: mimeType,
            bytes: bytes,
            base64Data: base64Data,
          ),
        );
      }
    });
    reader.readAsDataUrl(file);
  });

  input.click();
  return completer.future;
}
