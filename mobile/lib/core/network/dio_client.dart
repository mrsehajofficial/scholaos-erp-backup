import 'dart:async';

import 'package:dio/dio.dart';
import 'package:scholaos_mobile/core/config/app_config.dart';
import 'package:scholaos_mobile/core/storage/secure_storage.dart';

class ApiException implements Exception {
  ApiException({
    required this.statusCode,
    required this.title,
    required this.detail,
  });

  final int statusCode;
  final String title;
  final String detail;

  @override
  String toString() => '$title ($statusCode): $detail';
}

ApiException mapDioError(Object error) {
  if (error is ApiException) return error;
  if (error is DioException) {
    final status = error.response?.statusCode ?? 0;
    final data = error.response?.data;
    if (data is Map<String, dynamic>) {
      return ApiException(
        statusCode: status,
        title: (data['title'] as String?) ?? 'Request Failed',
        detail: (data['detail'] as String?) ?? error.message ?? 'Unknown error',
      );
    }
    return ApiException(
      statusCode: status,
      title: 'Network Error',
      detail: error.message ?? 'Unable to connect to ScholaOS server.',
    );
  }
  return ApiException(
    statusCode: 0,
    title: 'Unexpected Error',
    detail: error.toString(),
  );
}

class AuthDioClient {
  AuthDioClient({
    required TokenStorage tokenStorage,
    String? baseUrl,
    Dio? dio,
    Dio? refreshDio,
    this.onSessionExpired,
  }) : _tokenStorage = tokenStorage,
        _dio = dio ??
            Dio(
              BaseOptions(
                baseUrl: baseUrl ?? AppConfig.apiBaseUrl,
                connectTimeout: const Duration(seconds: 15),
                receiveTimeout: const Duration(seconds: 20),
                headers: {'Content-Type': 'application/json'},
              ),
            ),
        _refreshDio = refreshDio ??
            Dio(
              BaseOptions(
                baseUrl: baseUrl ?? AppConfig.apiBaseUrl,
                connectTimeout: const Duration(seconds: 15),
                receiveTimeout: const Duration(seconds: 20),
                headers: {'Content-Type': 'application/json'},
              ),
            ) {
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          if (options.extra['skipAuth'] != true) {
            final tokens = await _tokenStorage.readTokens();
            if (tokens != null) {
              options.headers['Authorization'] = 'Bearer ${tokens.accessToken}';
            }
          }
          handler.next(options);
        },
        onError: (error, handler) async {
          final status = error.response?.statusCode;
          final requestOptions = error.requestOptions;
          final alreadyRetried = requestOptions.extra['retried'] == true;
          final skipAuth = requestOptions.extra['skipAuth'] == true;

          if (status == 401 && !alreadyRetried && !skipAuth) {
            final newAccess = await _refreshSingleFlight();
            if (newAccess != null) {
              requestOptions.extra['retried'] = true;
              requestOptions.headers['Authorization'] = 'Bearer $newAccess';
              try {
                final retryResponse = await _dio.fetch(requestOptions);
                handler.resolve(retryResponse);
                return;
              } on DioException catch (retryErr) {
                handler.next(retryErr);
                return;
              }
            }
          }
          handler.next(error);
        },
      ),
    );
  }

  final TokenStorage _tokenStorage;
  final Dio _dio;
  final Dio _refreshDio;
  void Function()? onSessionExpired;
  Completer<String?>? _refreshCompleter;

  Dio get client => _dio;

  void setBaseUrl(String url) {
    final normalized = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (normalized.isEmpty) return;
    _dio.options.baseUrl = normalized;
    _refreshDio.options.baseUrl = normalized;
  }

  Future<String?> _refreshSingleFlight() async {
    if (_refreshCompleter != null) {
      return _refreshCompleter!.future;
    }
    _refreshCompleter = Completer<String?>();
    try {
      final existing = await _tokenStorage.readTokens();
      if (existing == null) {
        _refreshCompleter!.complete(null);
        return null;
      }

      final response = await _refreshDio.post<Map<String, dynamic>>(
        '/auth/refresh',
        data: {'refresh_token': existing.refreshToken},
      );
      final body = response.data;
      if (body == null) {
        await _tokenStorage.clearTokens();
        onSessionExpired?.call();
        _refreshCompleter!.complete(null);
        return null;
      }
      final next = AuthTokens(
        accessToken: body['access_token'] as String,
        refreshToken: body['refresh_token'] as String,
      );
      await _tokenStorage.saveTokens(next);
      _refreshCompleter!.complete(next.accessToken);
      return next.accessToken;
    } catch (_) {
      await _tokenStorage.clearTokens();
      onSessionExpired?.call();
      _refreshCompleter!.complete(null);
      return null;
    } finally {
      _refreshCompleter = null;
    }
  }
}
