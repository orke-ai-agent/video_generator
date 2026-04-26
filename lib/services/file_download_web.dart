// ignore_for_file: deprecated_member_use, avoid_web_libraries_in_flutter

import 'dart:convert';
import 'dart:html' as html;

void triggerBrowserDownload(String url, String fileName) {
  final anchor = html.AnchorElement(href: url)
    ..download = fileName
    ..style.display = 'none';
  html.document.body?.append(anchor);
  anchor.click();
  anchor.remove();
}

void triggerBrowserDownloadBytes(
  List<int> bytes,
  String mimeType,
  String fileName,
) {
  final blob = html.Blob([bytes], mimeType);
  final url = html.Url.createObjectUrl(blob);
  triggerBrowserDownload(url, fileName);
  html.Url.revokeObjectUrl(url);
}

void triggerBrowserDownloadDataUrl(String dataUrl, String fileName) {
  if (!dataUrl.startsWith('data:')) {
    triggerBrowserDownload(dataUrl, fileName);
    return;
  }
  final commaIndex = dataUrl.indexOf(',');
  if (commaIndex <= 0) {
    triggerBrowserDownload(dataUrl, fileName);
    return;
  }
  final metadata = dataUrl.substring(0, commaIndex);
  final mimeType = metadata
      .replaceFirst('data:', '')
      .split(';')
      .firstWhere(
        (item) => item.isNotEmpty,
        orElse: () => 'application/octet-stream',
      );
  final body = dataUrl.substring(commaIndex + 1);
  final bytes = metadata.contains(';base64')
      ? base64Decode(body)
      : utf8.encode(Uri.decodeComponent(body));
  triggerBrowserDownloadBytes(bytes, mimeType, fileName);
}
