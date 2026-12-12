import { Request, Response } from "express";
import Stripe from "stripe";
import { prisma } from "../config/prisma.js";
import { inngest } from "../inngest/index.js";


const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string)

const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

export const stripeWebhook = async(request:Request , response:Response)=>{
   let event;
if(endpointSecret){
  // Verify webhook signature and extract the event
  // See https://stripe.com/docs/webhooks#verify-events for more information.
  const sig = request.headers['stripe-signature'];

  try {
    event = stripe.webhooks.constructEvent(request.body, sig as string, endpointSecret);
  } catch (err) {
    response.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  // Handle the event
  switch (event.type) {
    case 'payment_intent.succeeded':
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        const paymentIntentId = paymentIntent.id;

        const session = await stripe.checkout.sessions.list({
            payment_intent : paymentIntentId
        })
        const {orderId} = session.data[0].metadata as any;
        

        // Mark as paid
        const paidOrder = await prisma.order.update({
            where: {id : orderId},
            data : {isPaid : true}
        })

       
        //decrease stock
    const orderItems = (Array.isArray(paidOrder.items)) ? paidOrder.items : [] as any[];
    for(const item of orderItems){
        await prisma.product.update({
            where : {id: item.product},
            data : {stock : {decrement : item.quantity}}
        })
    }

    //send stock update event for each product in the order

    for(const item of orderItems){
        await inngest.send({name : "inventory/stock.updated" , data : {productId : item.product}})
    }



     if(paidOrder){
        await inngest.send({name : "order/placed" , data : {orderId}})
     }

     //send stock update event for each product in the order

    for(const item of orderItems){
        await inngest.send({name : "inventory/stock.updated" , data : {productId : item.product}})
    }
     
      break;


    case 'payment_intent.canceled':
        case  'payment_intent.payment_failed' : {
          const paymentIntentFailure = event.data.object as Stripe.PaymentIntent;
          const paymentIntentFailureId = paymentIntentFailure.id;

          //getting session metadata
          const sessionFailure = await stripe.checkout.sessions.list({
            payment_intent : paymentIntentFailureId
          })

          const failureOrderId = (sessionFailure.data[0].metadata as any).orderId;

          await prisma.order.delete({where : {id : failureOrderId}})
          break;
        }
      
      
    default:
      console.log(`Unhandled event type ${event.type}`);
  }

  // Return a response to acknowledge receipt of the event
  response.json({received: true});
}
}