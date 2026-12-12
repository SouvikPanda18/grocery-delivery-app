

import { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { inngest } from "../inngest/index.js";
import Stripe from 'stripe'

//create order
//POST / api/orders

export const createOrder = async (req: Request, res: Response) => {
    const { items, shippingAddress, paymentMethod } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: "No order items" });
    }

    const requestedQuantities = new Map<string, number>();

    for (const item of items) {
        if (
            !item.product ||
            !Number.isInteger(item.quantity) ||
            item.quantity <= 0
        ) {
            return res.status(400).json({ message: "Invalid order quantity" });
        }

        const currentQuantity = requestedQuantities.get(item.product) || 0;
        requestedQuantities.set(item.product, currentQuantity + item.quantity);
    }

    const productIds = [...requestedQuantities.keys()];

    let result;

    try {
        result = await prisma.$transaction(async (tx) => {
            const products = await tx.product.findMany({
                where: { id: { in: productIds } }
            });

            const productMap: Record<string, (typeof products)[0]> = {};

            products.forEach((p) => {
                productMap[p.id] = p;
            });

            if (products.length !== productIds.length) {
                throw new Error("PRODUCT_NOT_FOUND");
            }

            const orderItems = productIds.map((productId) => {
                const product = productMap[productId];

                return {
                    product: product.id,
                    name: product.name,
                    image: product.image,
                    price: product.price,
                    quantity: requestedQuantities.get(productId)!,
                    unit: product.unit,
                };
            });

            for (const item of orderItems) {
                const updated = await tx.product.updateMany({
                    where: {
                        id: item.product,
                        stock: { gte: item.quantity }
                    },
                    data: {
                        stock: { decrement: item.quantity }
                    }
                });

                if (updated.count === 0) {
                    throw new Error("PRODUCT_OUT_OF_STOCK");
                }
            }

            const subtotal = orderItems.reduce(
                (sum, item) => sum + item.price * item.quantity,
                0
            );

            const deliveryFee = subtotal > 29 ? 0 : 49;
            const tax = Math.round(subtotal * 0.08 * 100) / 100;
            const total = Math.round((subtotal + deliveryFee + tax) * 100) / 100;

            const order = await tx.order.create({
                data: {
                    userId: req.user!.id,
                    items: orderItems,
                    shippingAddress,
                    paymentMethod,
                    subtotal,
                    tax,
                    total,
                    statusHistory: [
                        {
                            status: "Placed",
                            note: "Order placed successfully",
                            timestamp: new Date()
                        }
                    ]
                }
            });

            return { order, orderItems, total };
        });
    } catch (error) {
        if (error instanceof Error) {
            if (error.message === "PRODUCT_OUT_OF_STOCK") {
                return res.status(400).json({
                    message: "Insufficient stock for one or more products"
                });
            }

            if (error.message === "PRODUCT_NOT_FOUND") {
                return res.status(404).json({
                    message: "One or more products were not found"
                });
            }
        }

        throw error;
    }

    for (const item of result.orderItems) {
        await inngest.send({
            name: "inventory/stock.updated",
            data: { productIds: item.product }
        });
    }

    if (paymentMethod === "card") {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);

        const session = await stripe.checkout.sessions.create({
            success_url: `${req.headers.origin}/orders?clearCart=true`,
            cancel_url: `${req.headers.origin}/checkout`,
            line_items: [
                {
                    price_data: {
                        currency: "INR",
                        product_data: {
                            name: "Payment Groceries"
                        },
                        unit_amount: Math.round(result.total * 100)
                    },
                    quantity: 1
                }
            ],
            mode: "payment",
            metadata: { orderId: result.order.id }
        });

        return res.json({ url: session.url });
    }

    await inngest.send({
        name: "order/placed",
        data: { orderId: result.order.id }
    });

    return res.json({ order: result.order });
};


//get user orders
//GET/api/orders

export const getUserOrder = async(req: Request , res: Response)=>{
   const {status} = req.query;

   const where: any = {
    userId : req.user!.id,
    NOT : [{paymentMethod : "card" , isPaid : false}]
   }

   if(status && status !== "all"){
    where.status = status;
   }

   const orders = await prisma.order.findMany({
    where,
    include:{deliveryPartner: {select: {name : true , phone : true}}},
    orderBy : {createdAt : "desc"},
   })
   res.json({orders})
}

//Get single order
//GET/API/ORDERS/:ID

export const getOrder = async(req: Request , res: Response)=>{
     const order = await prisma.order.findFirst({
        where : {id : req.params.id as string , userId: req.user!.id},
        include : {deliveryPartner : {select : {
        name : true, phone : true, avatar: true, vehicleType:true
        }}}
     })
     if(!order){
        return res.status(404).json({message:"Order not found"});
     }
     res.json({order})
}

//update order status(admin)
//PUT/api/orders/:id/status

export const updateOrderStatus = async(req: Request , res: Response)=>{
    const {status , note} = req.body;
    const order = await prisma.order.findUnique({where : {id: req.params.id as string}})

    if(!order){
        return res.status(404).json({message : "Order not found"})
    }

    const history = (Array.isArray(order.statusHistory) ? order.statusHistory : []) as any[];

    history.push({status, note: note || `Order ${status.toLowerCase()}` , 
    timeStamp : new Date()})

    const updateOrder = await prisma.order.update({
        where : {id: req.params.id as string},
        data : {status , statusHistory: history}
    })
    res.json({order:updateOrder})
}

//get all order(admin)
//GET/api/orders/all

export const getAllOrders = async(req: Request , res: Response)=>{
    const orders = await prisma.order.findMany({
        where:{NOT : [{paymentMethod : "card" , isPaid:false}]},
        include:{user : {select : {name : true , email:true}},
        deliveryPartner : {select : {name:true , phone:true , email:true}}
    },
    orderBy: {createdAt: "desc"},
    })
    res.json({orders})
}

//Get order location
//GET /api/orders/:id/loacation

export const getOrderLocation = async(req: Request , res: Response)=>{
  const order = await prisma.order.findFirst({
    where: {id : req.params.id as string, userId: req.user!.id},
    select : {liveLocation : true , status:true}
  }
  )
  if(!order) return res.status(404).json({message : "Order not found"});
  res.json({liveLocation : order.liveLocation, status:order.status})
}