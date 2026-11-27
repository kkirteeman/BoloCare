import type { ErrorRequestHandler, RequestHandler } from "express";

export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFoundHandler: RequestHandler = (_request, _response, next) => {
  next(new AppError("Route not found.", 404));
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (response.headersSent) return;

  const statusCode =
    error instanceof AppError
      ? error.statusCode
      : typeof error?.status === "number" && error.status >= 400 && error.status < 500
        ? error.status
        : 500;
  const message = statusCode < 500 ? error.message : "Internal server error.";

  if (statusCode >= 500) {
    console.error(error);
  }

  response.status(statusCode).json({ error: message });
};
