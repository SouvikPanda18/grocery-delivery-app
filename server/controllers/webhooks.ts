import { Request, Response } from "express";
import Stripe from "stripe";
import { prisma } from "../config/prisma.js";
import { inngest } from "../inngest/index.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);
const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

export const stripeWebhook = async (request: Request, response: Response) => {
  if (!endpointSecret) {
    response.status(500).send("STRIPE_WEBHOOK_SECRET is not configured");
    return;
  }

  const sig = request.headers["stripe-signature"];
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(request.body, sig as string, endpointSecret);
  } catch (err: any) {
    response.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  try {
    switch (event.type) {
      case "payment_intent.succeeded": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        const sessions = await stripe.checkout.sessions.list({
          payment_intent: paymentIntent.id,
          limit: 1,
        });

        const orderId = sessions.data[0]?.metadata?.orderId;
        if (!orderId) break;

        const existingOrder = await prisma.order.findUnique({ where: { id: orderId } });
        if (!existingOrder || existingOrder.isPaid) break;

        const paidOrder = await prisma.order.update({
          where: { id: orderId },
          data: { isPaid: true },
        });

        const orderItems = Array.isArray(paidOrder.items) ? (paidOrder.items as any[]) : [];

        for (const item of orderItems) {
          await prisma.product.update({
            where: { id: item.product },
            data: { stock: { decrement: item.quantity } },
          });
        }

        await inngest.send([
          { name: "order/placed", data: { orderId } },
          ...orderItems.map((item) => ({
            name: "inventory/stock.updated",
            data: { productId: item.product },
          })),
        ]);
        break;
      }

      case "payment_intent.canceled":
      case "payment_intent.payment_failed": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        const sessions = await stripe.checkout.sessions.list({
          payment_intent: paymentIntent.id,
          limit: 1,
        });

        const failureOrderId = sessions.data[0]?.metadata?.orderId;
        if (!failureOrderId) break;

        await prisma.order.deleteMany({
          where: { id: failureOrderId, isPaid: false },
        });
        break;
      }

      default:
        console.log(`Unhandled event type ${event.type}`);
    }

    response.json({ received: true });
  } catch (err: any) {
    console.error("Stripe webhook handler error:", err);
    response.status(500).json({ message: err.message });
  }
};