import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:get/get.dart';

import 'controllers/video_generator_controller.dart';
import 'pages/video_generator_page.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  FlutterError.onError = (details) {
    FlutterError.presentError(details);
    debugPrint('[FlutterError] ${details.exceptionAsString()}');
    debugPrintStack(stackTrace: details.stack);
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    debugPrint('[PlatformDispatcher] $error');
    debugPrintStack(stackTrace: stack);
    return true;
  };
  runApp(const VideoMakerApp());
}

class VideoMakerApp extends StatelessWidget {
  const VideoMakerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return GetMaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'Video Maker',
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF7A3CFF),
          brightness: Brightness.light,
        ),
        scaffoldBackgroundColor: Colors.white,
        cardTheme: const CardThemeData(
          color: Colors.white,
          elevation: 0,
          margin: EdgeInsets.zero,
        ),
      ),
      initialBinding: BindingsBuilder(() {
        if (!Get.isRegistered<VideoGeneratorController>()) {
          Get.put(VideoGeneratorController(), permanent: true);
        }
      }),
      home: const VideoGeneratorPage(),
    );
  }
}
