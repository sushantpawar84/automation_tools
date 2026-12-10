/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
package com.example.controller;

/** Synthetic Spring exception handler used only by the regression tests. */
@ControllerAdvice
public class ApiExceptionHandler {

    @ExceptionHandler(HttpRequestIncorrectParamterException.class)
    public ResponseEntity<Object> badParameter(HttpRequestIncorrectParamterException e) {
        return new ResponseEntity<>(e.getMessage(), HttpStatus.BAD_REQUEST);
    }

    @ExceptionHandler(AuthorizationFailedException.class)
    public ResponseEntity<Object> unauthorized(AuthorizationFailedException e) {
        return new ResponseEntity<>(e.getMessage(), HttpStatus.UNAUTHORIZED);
    }
}
