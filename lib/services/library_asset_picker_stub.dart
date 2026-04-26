import 'dart:typed_data';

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
  return null;
}
